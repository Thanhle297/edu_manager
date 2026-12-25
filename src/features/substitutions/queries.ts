import "server-only";
import { and, between, eq, gte, inArray, lte, or } from "drizzle-orm";
import { getDb, type DbExecutor } from "@/db/client";
import {
  boardingDuties,
  boardingLocations,
  boardingShifts,
  classes,
  leaves,
  periodTimes,
  semesters,
  staff,
  staffSubjects,
  subjects,
  substitutions,
  teachingAssignments,
  timetableSlots,
  timetableVersions,
} from "@/db/schema";
import {
  activeVersion,
  addDays,
  affectedDuties,
  affectedSlots,
  compareVietnameseNames,
  eachDate,
  holidayOn,
  isHoliday,
  monthRange,
  uncoveredSlots,
  weekStart,
  type Session,
} from "@/domain";
import { groupBy } from "@/domain/collections";
import { now } from "@/lib/now";
import { requireAdmin, requireStaff } from "@/server/authz";
import { loadHolidays } from "@/server/holidays";
import {
  buildRows,
  compareLessons,
  dutiesOnLeave,
  personLookup,
  summarizeByStaff,
  type BoardContext,
  type Person,
  type SubstitutionRow,
} from "./rules";

/**
 * Mọi dữ liệu cần để xét nghỉ phép và dạy thay trong `from`..`to`, nới ra cho tròn tuần để số tiết
 * trong tuần được đếm đúng. Chỉ nạp ô của các bản TKB áp dụng trong khoảng đó, ô đang được lượt dạy
 * thay trỏ tới, và ô `slotId` nếu có.
 */
function loadContext(db: DbExecutor, fromDate: string, toDate: string, slotId?: number): BoardContext {
  const from = weekStart(fromDate);
  const to = addDays(weekStart(toDate), 6);
  const semesterRows = db.select().from(semesters).all();
  const versions = db.select().from(timetableVersions).all();
  const active = new Set(
    eachDate(from, to).map((date) => activeVersion(versions, date, semesterRows)?.id ?? 0),
  );
  const inRange = between(substitutions.date, from, to);
  const holidays = loadHolidays(db);
  const onSchoolDay = ({ date }: { date: string }) => !isHoliday(date, holidays);
  return {
    semesters: semesterRows,
    versions,
    slots: db
      .select()
      .from(timetableSlots)
      .where(
        or(
          inArray(timetableSlots.versionId, [...active]),
          inArray(
            timetableSlots.id,
            db.select({ id: substitutions.slotId }).from(substitutions).where(inRange),
          ),
          slotId === undefined ? undefined : eq(timetableSlots.id, slotId),
        ),
      )
      .all(),
    assignments: db.select().from(teachingAssignments).all(),
    staff: db
      .select({
        id: staff.id,
        code: staff.code,
        fullName: staff.fullName,
        kind: staff.kind,
        departmentId: staff.departmentId,
        active: staff.active,
      })
      .from(staff)
      .all(),
    staffSubjects: db.select().from(staffSubjects).all(),
    subjects: db.select({ id: subjects.id, name: subjects.name }).from(subjects).all(),
    classes: db.select({ id: classes.id, name: classes.name }).from(classes).all(),
    periodTimes: db.select().from(periodTimes).all(),
    // Không lấy lý do nghỉ: dữ liệu này được dùng để dựng bảng dán bảng tin.
    leaves: db
      .select({
        staffId: leaves.staffId,
        fromDate: leaves.fromDate,
        toDate: leaves.toDate,
        session: leaves.session,
      })
      .from(leaves)
      .where(and(lte(leaves.fromDate, to), gte(leaves.toDate, from)))
      .all(),
    substitutions: db.select().from(substitutions).where(inRange).all().filter(onSchoolDay),
    shifts: db.select().from(boardingShifts).all(),
    duties: db
      .select()
      .from(boardingDuties)
      .where(between(boardingDuties.date, from, to))
      .all()
      .filter(onSchoolDay),
    holidays,
  };
}

/**
 * Trả về hàm đọc dữ liệu đồng bộ để `actions.ts` gọi được bên trong transaction. Quyền được kiểm
 * tra ở đây, trước khi trao hàm ra.
 */
export async function getSubstitutionContextLoader() {
  await requireAdmin();
  return loadContext;
}

export interface DutyOnLeave extends Person {
  id: number;
  date: string;
  shiftName: string;
  time: string;
  locationName: string;
}

export interface SubstitutionBoard {
  from: string;
  to: string;
  today: string;
  /** Các ngày trường nghỉ trong khoảng, kèm tên ngày nghỉ; những ngày này không có tiết nào. */
  holidays: { date: string; name: string }[];
  rows: SubstitutionRow[];
  /** Ca trực bán trú chưa diễn ra của người nghỉ. */
  duties: DutyOnLeave[];
}

/**
 * Dạy thay trong khoảng ngày, dành cho BGH; dùng cho trang dạy thay, xuất Excel và trang tổng quan.
 * Tiết chưa ổn là các dòng có `status !== "covered"`.
 */
export async function getSubstitutionBoard(from: string, to: string): Promise<SubstitutionBoard> {
  await requireAdmin();
  const context = loadContext(getDb(), from, to);
  const moment = now();
  const person = personLookup(context.staff);
  const shifts = new Map(context.shifts.map((shift) => [shift.id, shift]));
  const locations = new Map(
    getDb()
      .select({ id: boardingLocations.id, name: boardingLocations.name })
      .from(boardingLocations)
      .all()
      .map((item) => [item.id, item.name]),
  );
  return {
    from,
    to,
    today: moment.date,
    holidays: eachDate(from, to).flatMap((date) => {
      const holiday = holidayOn(date, context.holidays);
      return holiday ? [{ date, name: holiday.name }] : [];
    }),
    rows: buildRows(context, from, to, moment),
    duties: dutiesOnLeave(context, from, to).map((duty) => {
      const shift = shifts.get(duty.shiftId)!;
      return {
        ...person(duty.staffId),
        id: duty.id,
        date: duty.date,
        shiftName: shift.name,
        time: `${shift.startTime}-${shift.endTime}`,
        locationName: locations.get(duty.locationId) ?? "",
      };
    }),
  };
}

/** Tổng hợp dạy thay và tiết vắng của từng người trong tháng `YYYY-MM`. */
export async function getMonthlySummary(month: string) {
  await requireAdmin();
  const { from, to } = monthRange(month);
  const moment = now();
  const rows = buildRows(loadContext(getDb(), from, to), from, to, moment);
  const withoutLeave = groupBy(
    rows.filter((row) => !row.onLeave),
    (row) => row.date,
  );
  return {
    month,
    from,
    to,
    today: moment.date,
    ...summarizeByStaff(rows),
    /** Số lượt dạy thay mà GV vắng không còn đơn nghỉ, theo từng ngày. */
    withoutLeave: [...withoutLeave].map(([date, items]) => ({ date, count: items.length })),
  };
}

export type MonthlySummary = Awaited<ReturnType<typeof getMonthlySummary>>;

export interface LeaveRow extends Person {
  id: number;
  kind: "teacher" | "boarding";
  fromDate: string;
  toDate: string;
  session: Session | null;
  reason: string | null;
  /** Số tiết dạy, số tiết trong đó chưa có người dạy thay, số ca trực chưa diễn ra. */
  lessons: number;
  uncovered: number;
  duties: number;
}

/** Các đơn nghỉ có ngày nằm trong `from`..`to`, mới nhất trước. */
export async function listLeaves(filter: {
  from: string;
  to: string;
  staffId: number | null;
}): Promise<LeaveRow[]> {
  await requireAdmin();
  const db = getDb();
  const found = db
    .select({
      id: leaves.id,
      staffId: leaves.staffId,
      code: staff.code,
      fullName: staff.fullName,
      kind: staff.kind,
      fromDate: leaves.fromDate,
      toDate: leaves.toDate,
      session: leaves.session,
      reason: leaves.reason,
    })
    .from(leaves)
    .innerJoin(staff, eq(staff.id, leaves.staffId))
    .where(
      and(
        lte(leaves.fromDate, filter.to),
        gte(leaves.toDate, filter.from),
        filter.staffId === null ? undefined : eq(leaves.staffId, filter.staffId),
      ),
    )
    .all();
  if (found.length === 0) return [];

  const dates = found.flatMap((leave) => [leave.fromDate, leave.toDate]).sort();
  const context = loadContext(db, dates[0], dates[dates.length - 1]);
  return found
    .map((leave) => {
      const affected = affectedSlots(leave, context);
      return {
        ...leave,
        lessons: affected.length,
        uncovered: uncoveredSlots(affected, context.substitutions).length,
        duties: affectedDuties(leave, context.duties, context.shifts).length,
      };
    })
    .sort(
      (a, b) =>
        b.fromDate.localeCompare(a.fromDate) ||
        compareVietnameseNames(a.fullName, b.fullName) ||
        a.id - b.id,
    );
}

export interface StaffOption extends Person {
  active: boolean;
}

/** Mọi nhân sự để lọc và chọn người nghỉ, xếp theo tên. */
export async function listStaffOptions(): Promise<StaffOption[]> {
  await requireAdmin();
  return getDb()
    .select({
      staffId: staff.id,
      code: staff.code,
      fullName: staff.fullName,
      active: staff.active,
    })
    .from(staff)
    .all()
    .sort((a, b) => compareVietnameseNames(a.fullName, b.fullName) || a.staffId - b.staffId);
}

export interface MySubstitution {
  id: number;
  date: string;
  session: Session;
  period: number;
  time: string | null;
  className: string;
  subjectName: string;
  absentName: string;
  note: string | null;
}

/** Lịch dạy thay của chính người đang đăng nhập, xếp theo ngày, buổi, tiết; bỏ ngày trường nghỉ. */
export async function listMySubstitutions(from: string, to: string): Promise<MySubstitution[]> {
  const { staffId } = await requireStaff();
  const db = getDb();
  const holidays = loadHolidays(db);
  return db
    .select({
      id: substitutions.id,
      date: substitutions.date,
      session: substitutions.session,
      period: substitutions.period,
      startTime: periodTimes.startTime,
      endTime: periodTimes.endTime,
      className: classes.name,
      subjectName: subjects.name,
      absentName: staff.fullName,
      note: substitutions.note,
    })
    .from(substitutions)
    .innerJoin(timetableSlots, eq(timetableSlots.id, substitutions.slotId))
    .innerJoin(teachingAssignments, eq(teachingAssignments.id, timetableSlots.assignmentId))
    .innerJoin(subjects, eq(subjects.id, teachingAssignments.subjectId))
    .innerJoin(classes, eq(classes.id, timetableSlots.classId))
    .innerJoin(staff, eq(staff.id, substitutions.absentStaffId))
    .leftJoin(
      periodTimes,
      and(
        eq(periodTimes.session, substitutions.session),
        eq(periodTimes.period, substitutions.period),
      ),
    )
    .where(and(eq(substitutions.substituteStaffId, staffId), between(substitutions.date, from, to)))
    .all()
    .filter((row) => !isHoliday(row.date, holidays))
    .sort(compareLessons)
    .map(({ startTime, endTime, ...row }) => ({
      ...row,
      time: startTime && endTime ? `${startTime}-${endTime}` : null,
    }));
}
