import "server-only";
import { and, between, eq, gte, inArray, lte } from "drizzle-orm";

import { getDb } from "@/db/client";
import {
  boardingDuties,
  boardingLocations,
  boardingShifts,
  classes,
  leaves,
  periodTimes,
  semesters,
  staff,
  subjects,
  substitutions,
  teachingAssignments,
  timetableSlots,
  timetableVersions,
} from "@/db/schema";
import {
  addDays,
  createSchedule,
  eachDate,
  holidayOn,
  leaveCovers,
  leaveCoversShift,
  monthOf,
  monthRange,
  periodTimeLookup,
  summarizeDutyPay,
  weekStart,
  type DutyStatus,
  type PeriodTime,
  type Session,
} from "@/domain";
import { listMySubstitutions } from "@/features/substitutions/queries";
import { today } from "@/lib/today";
import { requireStaff } from "@/server/authz";
import { loadHolidays } from "@/server/holidays";

interface EntryBase {
  key: string;
  /** "08:05-08:50"; `null` khi chưa khai báo khung giờ. */
  time: string | null;
}

interface LessonBase extends EntryBase {
  session: Session;
  period: number;
  className: string;
  subjectName: string;
}

export type ScheduleEntry =
  | (LessonBase & {
      kind: "lesson";
      /** Chính mình đang nghỉ buổi này. */
      onLeave: boolean;
      substituteName: string | null;
    })
  | (LessonBase & {
      kind: "cover";
      absentName: string;
      note: string | null;
      /** Chính mình (người được phân dạy thay) đang nghỉ buổi này. */
      onLeave: boolean;
    })
  | (EntryBase & {
      kind: "duty";
      time: string;
      shiftName: string;
      locationName: string;
      status: DutyStatus;
      onLeave: boolean;
    });

export interface ScheduleDay {
  date: string;
  /** Tên ngày nghỉ của trường; ngày nghỉ thì không có mục nào. */
  holiday: string | null;
  entries: ScheduleEntry[];
}

export interface MySchedule {
  today: string;
  monday: string;
  /** Thứ Hai đến thứ Bảy. */
  days: ScheduleDay[];
  pay: {
    month: string;
    count: number;
    amountVnd: number;
    shifts: { shiftId: number; shiftName: string; count: number; amountVnd: number }[];
    /** Lượt đã qua ngày mà chưa xác nhận. */
    unconfirmed: number;
  };
}

const timeRange = (start: string, end: string) => `${start}-${end}`;

/** Mốc xếp khi cả buổi chưa khai khung giờ: sáng trước, chiều sau ca trực trưa. */
const SESSION_START: Record<Session, string> = { S: "00:00", C: "13:00" };

/**
 * Giờ dùng để xếp một tiết. Tiết chưa khai khung giờ lấy theo tiết gần nhất đã khai trong cùng buổi
 * (ưu tiên tiết đứng trước), rồi số tiết phân thứ tự.
 */
function lessonAnchor(times: readonly PeriodTime[], session: Session, period: number): string {
  const sameSession = times
    .filter((time) => time.session === session)
    .sort((a, b) => a.period - b.period);
  const nearest = sameSession.findLast((time) => time.period <= period) ?? sameSession[0];
  return nearest?.startTime ?? SESSION_START[session];
}

function sortKey(times: readonly PeriodTime[], entry: ScheduleEntry): string {
  if (entry.kind === "duty") return entry.time;
  const { session, period } = entry;
  return `${lessonAnchor(times, session, period)}|${session}|${String(period).padStart(2, "0")}`;
}

/**
 * Lịch một tuần (chứa `date`) và công trực trong tháng của chính người đang đăng nhập. Tháng là tháng
 * của hôm nay nếu tuần chứa hôm nay, ngược lại là tháng của thứ Hai tuần đó.
 */
export async function getMySchedule(date: string): Promise<MySchedule> {
  const { staffId } = await requireStaff();
  const db = getDb();
  const monday = weekStart(date);
  const saturday = addDays(monday, 5);
  const dates = eachDate(monday, saturday);
  const now = today();
  const month = monthOf(dates.includes(now) ? now : monday);
  const holidays = loadHolidays(db);

  // Chỉ nạp bản đã công bố: bản nháp không được lộ ra cho giáo viên.
  const versions = db
    .select()
    .from(timetableVersions)
    .where(eq(timetableVersions.status, "published"))
    .all();
  const slots = db
    .select({
      id: timetableSlots.id,
      versionId: timetableSlots.versionId,
      weekday: timetableSlots.weekday,
      session: timetableSlots.session,
      period: timetableSlots.period,
      assignmentId: timetableSlots.assignmentId,
      classId: timetableSlots.classId,
      staffId: timetableSlots.staffId,
      className: classes.name,
      subjectName: subjects.name,
    })
    .from(timetableSlots)
    .innerJoin(teachingAssignments, eq(teachingAssignments.id, timetableSlots.assignmentId))
    .innerJoin(subjects, eq(subjects.id, teachingAssignments.subjectId))
    .innerJoin(classes, eq(classes.id, timetableSlots.classId))
    .where(
      and(
        eq(timetableSlots.staffId, staffId),
        inArray(
          timetableSlots.versionId,
          versions.map((version) => version.id),
        ),
      ),
    )
    .all();
  const schedule = createSchedule({
    semesters: db.select().from(semesters).all(),
    versions,
    slots,
    holidays,
  });
  const times = db.select().from(periodTimes).all();
  const periodTime = periodTimeLookup(times);

  // Không chọn lý do nghỉ.
  const myLeaves = db
    .select({
      staffId: leaves.staffId,
      fromDate: leaves.fromDate,
      toDate: leaves.toDate,
      session: leaves.session,
    })
    .from(leaves)
    .where(
      and(eq(leaves.staffId, staffId), lte(leaves.fromDate, saturday), gte(leaves.toDate, monday)),
    )
    .all();
  const substitutes = new Map(
    db
      .select({
        date: substitutions.date,
        slotId: substitutions.slotId,
        fullName: staff.fullName,
      })
      .from(substitutions)
      .innerJoin(staff, eq(staff.id, substitutions.substituteStaffId))
      .where(
        and(
          eq(substitutions.absentStaffId, staffId),
          between(substitutions.date, monday, saturday),
        ),
      )
      .all()
      .map((row) => [`${row.date}|${row.slotId}`, row.fullName]),
  );
  const covers = await listMySubstitutions(monday, saturday);

  const shifts = db.select().from(boardingShifts).all();
  const shiftById = new Map(shifts.map((shift) => [shift.id, shift]));
  const range = monthRange(month);
  const duties = db
    .select({
      id: boardingDuties.id,
      date: boardingDuties.date,
      shiftId: boardingDuties.shiftId,
      locationId: boardingDuties.locationId,
      staffId: boardingDuties.staffId,
      status: boardingDuties.status,
      rateVndSnapshot: boardingDuties.rateVndSnapshot,
      locationName: boardingLocations.name,
    })
    .from(boardingDuties)
    .innerJoin(boardingLocations, eq(boardingLocations.id, boardingDuties.locationId))
    .where(
      and(
        eq(boardingDuties.staffId, staffId),
        between(
          boardingDuties.date,
          monday < range.from ? monday : range.from,
          saturday > range.to ? saturday : range.to,
        ),
      ),
    )
    .all();

  const days = dates.map((day): ScheduleDay => {
    const holiday = holidayOn(day, holidays)?.name ?? null;
    if (holiday) return { date: day, holiday, entries: [] };

    const lessons = schedule.slotsOn(day).map((slot): ScheduleEntry => {
      const time = periodTime(slot.session, slot.period);
      return {
        kind: "lesson",
        key: `lesson-${slot.id}`,
        session: slot.session,
        period: slot.period,
        time: time && timeRange(time.startTime, time.endTime),
        className: slot.className,
        subjectName: slot.subjectName,
        onLeave: myLeaves.some((leave) => leaveCovers(leave, day, slot.session)),
        substituteName: substitutes.get(`${day}|${slot.id}`) ?? null,
      };
    });
    const covered = covers
      .filter((item) => item.date === day)
      .map(
        (item): ScheduleEntry => ({
          kind: "cover",
          key: `cover-${item.id}`,
          session: item.session,
          period: item.period,
          time: item.time,
          className: item.className,
          subjectName: item.subjectName,
          absentName: item.absentName,
          note: item.note,
          onLeave: myLeaves.some((leave) => leaveCovers(leave, day, item.session)),
        }),
      );
    const onDuty = duties
      .filter((duty) => duty.date === day)
      .map((duty): ScheduleEntry => {
        const shift = shiftById.get(duty.shiftId)!;
        return {
          kind: "duty",
          key: `duty-${duty.id}`,
          time: timeRange(shift.startTime, shift.endTime),
          shiftName: shift.name,
          locationName: duty.locationName,
          status: duty.status,
          onLeave:
            duty.status === "planned" &&
            myLeaves.some((leave) => leaveCoversShift(leave, day, shift)),
        };
      });

    return {
      date: day,
      holiday,
      entries: [...lessons, ...covered, ...onDuty].sort((a, b) =>
        sortKey(times, a).localeCompare(sortKey(times, b)),
      ),
    };
  });

  const summary = summarizeDutyPay(month, {
    duties,
    shifts,
    staff: db
      .select({ id: staff.id, fullName: staff.fullName })
      .from(staff)
      .where(eq(staff.id, staffId))
      .all(),
  });

  return {
    today: now,
    monday,
    days,
    pay: {
      month,
      count: summary.total.count,
      amountVnd: summary.total.amountVnd,
      shifts: (summary.staff[0]?.shifts ?? []).map(({ shiftId, shiftName, count, amountVnd }) => ({
        shiftId,
        shiftName,
        count,
        amountVnd,
      })),
      unconfirmed: duties.filter(
        (duty) =>
          duty.status === "planned" &&
          duty.date < now &&
          duty.date >= range.from &&
          duty.date <= range.to &&
          !holidayOn(duty.date, holidays),
      ).length,
    },
  };
}
