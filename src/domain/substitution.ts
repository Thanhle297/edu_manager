import { isAssignmentActive } from "./assignments";
import { groupBy } from "./collections";
import { eachDate, formatDate, timesOverlap, weekDates } from "./dates";
import { isHoliday } from "./holidays";
import { compareVietnameseNames, nameLookup } from "./names";
import { createSchedule, leaveCovers, periodLabel, periodTimeLookup } from "./schedule";
import type { ScheduleData } from "./schedule";
import { compareCells } from "./timetable";
import type {
  AssignmentDates,
  BoardingShift,
  DutyStatus,
  Leave,
  Named,
  PeriodTime,
  StaffKind,
  Substitution,
  VersionedSlot,
} from "./types";

export interface AffectedSlot<S extends VersionedSlot = VersionedSlot> {
  date: string;
  slot: S;
}

export interface SubstituteStaff {
  id: number;
  fullName: string;
  kind: StaffKind;
  departmentId: number | null;
  active: boolean;
}

/**
 * Dữ liệu để xét người dạy thay. `slots`, `leaves`, `substitutions`, `duties` cần phủ
 * hết tuần chứa ngày dạy thay để đếm đúng số tiết trong tuần.
 */
export interface SubstitutionContext extends ScheduleData {
  assignments: readonly (AssignmentDates & {
    id: number;
    semesterId: number;
    classId: number;
    subjectId: number;
    staffId: number;
  })[];
  staff: readonly SubstituteStaff[];
  staffSubjects: readonly { staffId: number; subjectId: number }[];
  subjects: readonly Named[];
  classes: readonly Named[];
  periodTimes: readonly PeriodTime[];
  leaves: readonly Leave[];
  substitutions: readonly Substitution[];
  shifts: readonly BoardingShift[];
  duties: readonly { date: string; shiftId: number; staffId: number; status: DutyStatus }[];
}

/** Tiết cần người dạy thay: một ô TKB vào một ngày cụ thể. */
export interface SubstitutionRequest {
  date: string;
  slotId: number;
}

export type SubstituteBlockCode =
  | "slot_not_found"
  | "slot_not_active"
  | "staff_not_found"
  | "absent_teacher"
  | "not_teacher"
  | "inactive"
  | "on_leave"
  | "teaching"
  | "already_substituting"
  | "on_duty"
  | "missing_period_time";

export interface SubstituteBlock {
  code: SubstituteBlockCode;
  message: string;
}

export interface SubstituteCheck {
  allowed: boolean;
  /** Mọi lý do không nhận được; rỗng khi `allowed`. */
  blocks: SubstituteBlock[];
}

export interface SubstituteSuggestion {
  staffId: number;
  fullName: string;
  sameSubject: boolean;
  sameDepartment: boolean;
  teachesClass: boolean;
  /** Số tiết phải dạy trong ngày đó, gồm cả tiết dạy thay, trừ buổi nghỉ. */
  periodsInDay: number;
  /** Như trên, cho cả tuần chứa ngày đó. */
  periodsInWeek: number;
  /** Lý do bằng tiếng Việt, theo thứ tự ưu tiên. */
  reasons: string[];
}

/**
 * Các tiết dạy bị ảnh hưởng bởi một đơn nghỉ, theo đúng bản TKB áp dụng từng ngày,
 * xếp theo ngày, buổi, tiết.
 */
export function affectedSlots<S extends VersionedSlot>(
  leave: Leave,
  data: ScheduleData<S>,
): AffectedSlot<S>[] {
  const schedule = createSchedule({
    ...data,
    slots: data.slots.filter((slot) => slot.staffId === leave.staffId),
  });
  return eachDate(leave.fromDate, leave.toDate).flatMap((date) =>
    schedule
      .slotsOn(date)
      .filter((slot) => leaveCovers(leave, date, slot.session))
      .sort(compareCells)
      .map((slot) => ({ date, slot })),
  );
}

/** Các tiết bị ảnh hưởng mà chưa có người dạy thay. */
export function uncoveredSlots<S extends VersionedSlot>(
  affected: readonly AffectedSlot<S>[],
  substitutions: readonly { date: string; slotId: number }[],
): AffectedSlot<S>[] {
  const covered = new Set(substitutions.map((item) => `${item.date}|${item.slotId}`));
  return affected.filter((item) => !covered.has(`${item.date}|${item.slot.id}`));
}

interface PreparedRequest {
  slot: VersionedSlot;
  semesterId: number;
  slotsOn: (date: string) => readonly VersionedSlot[];
  isOnLeave: (staffId: number, date: string, session: VersionedSlot["session"]) => boolean;
  blocksFor: (person: SubstituteStaff) => SubstituteBlock[];
}

/** Dựng chỉ mục cho một tiết cần dạy thay; trả về lý do khi tiết đó không hợp lệ. */
function prepare(
  context: SubstitutionContext,
  request: SubstitutionRequest,
): PreparedRequest | SubstituteBlock {
  const { date } = request;
  const slot = context.slots.find((item) => item.id === request.slotId);
  if (!slot) return { code: "slot_not_found", message: "Không tìm thấy tiết cần dạy thay" };

  const schedule = createSchedule(context);
  const version = schedule.versionOn(date);
  const slotsToday = schedule.slotsOn(date);
  if (!version || !slotsToday.some((item) => item.id === slot.id)) {
    return {
      code: "slot_not_active",
      message: `Tiết này không có trong thời khóa biểu áp dụng ngày ${formatDate(date)}`,
    };
  }

  const { session, period } = slot;
  const className = nameLookup(context.classes, "Lớp");
  const samePeriod = (item: { session: string; period: number }) =>
    item.session === session && item.period === period;

  const teachingNow = new Map(
    slotsToday.filter(samePeriod).map((item) => [item.staffId, item.classId]),
  );
  const substitutingNow = new Map(
    context.substitutions
      .filter((item) => item.date === date && samePeriod(item))
      .map((item) => [item.substituteStaffId, item.slotId]),
  );
  const classOfSlot = new Map(context.slots.map((item) => [item.id, item.classId]));
  const leavesByStaff = groupBy(context.leaves, (leave) => leave.staffId);
  const isOnLeave: PreparedRequest["isOnLeave"] = (staffId, day, half) =>
    leavesByStaff.get(staffId)?.some((leave) => leaveCovers(leave, day, half)) ?? false;

  const shifts = new Map(context.shifts.map((shift) => [shift.id, shift]));
  const dutiesByStaff = groupBy(
    context.duties.filter((duty) => duty.date === date && duty.status !== "absent"),
    (duty) => duty.staffId,
  );
  const time = periodTimeLookup(context.periodTimes)(session, period);

  const dutyBlock = (staffId: number): SubstituteBlock | null => {
    const duties = dutiesByStaff.get(staffId);
    if (!duties) return null;
    if (!time) {
      return {
        code: "missing_period_time",
        message: `Chưa khai báo giờ của ${periodLabel(session, period)} nên không đối chiếu được với ca trực trong ngày`,
      };
    }
    for (const duty of duties) {
      const shift = shifts.get(duty.shiftId);
      if (shift && timesOverlap(shift, time)) {
        return {
          code: "on_duty",
          message: `Có ca trực "${shift.name}" (${shift.startTime}-${shift.endTime}) trùng giờ tiết này`,
        };
      }
    }
    return null;
  };

  const blocksFor = (person: SubstituteStaff): SubstituteBlock[] => {
    const blocks: SubstituteBlock[] = [];
    if (person.id === slot.staffId) {
      blocks.push({ code: "absent_teacher", message: "Là giáo viên của chính tiết này" });
    }
    if (person.kind !== "teacher") {
      blocks.push({ code: "not_teacher", message: "Là bảo mẫu, không dạy thay được" });
    }
    if (!person.active) blocks.push({ code: "inactive", message: "Đã ngừng hoạt động" });

    const teachingClass = teachingNow.get(person.id);
    if (isOnLeave(person.id, date, session)) {
      blocks.push({ code: "on_leave", message: "Đang nghỉ phép buổi này" });
    } else if (teachingClass !== undefined && person.id !== slot.staffId) {
      blocks.push({
        code: "teaching",
        message: `Đang dạy lớp ${className(teachingClass)} tiết này`,
      });
    }

    const substitutedSlot = substitutingNow.get(person.id);
    if (substitutedSlot === slot.id) {
      blocks.push({
        code: "already_substituting",
        message: "Đã được phân công dạy thay chính tiết này",
      });
    } else if (substitutedSlot !== undefined) {
      const classId = classOfSlot.get(substitutedSlot);
      const target = classId === undefined ? "lớp khác" : `lớp ${className(classId)}`;
      blocks.push({
        code: "already_substituting",
        message: `Đã nhận dạy thay ${target} tiết này`,
      });
    }

    const duty = dutyBlock(person.id);
    if (duty) blocks.push(duty);
    return blocks;
  };

  return {
    slot,
    semesterId: version.semesterId,
    slotsOn: schedule.slotsOn,
    isOnLeave,
    blocksFor,
  };
}

/**
 * Kiểm tra một người cụ thể có nhận dạy thay tiết này được không. Server Action gọi lại
 * hàm này trước khi ghi, nên luôn khớp với danh sách của `suggestSubstitutes`.
 */
export function canSubstitute(
  context: SubstitutionContext,
  request: SubstitutionRequest,
  staffId: number,
): SubstituteCheck {
  const prepared = prepare(context, request);
  if ("code" in prepared) return { allowed: false, blocks: [prepared] };
  const person = context.staff.find((item) => item.id === staffId);
  const blocks: SubstituteBlock[] = person
    ? prepared.blocksFor(person)
    : [{ code: "staff_not_found", message: "Không tìm thấy giáo viên này" }];
  return { allowed: blocks.length === 0, blocks };
}

/**
 * Đếm số tiết phải dạy của từng người trong các ngày đã cho, gồm cả tiết dạy thay. Lượt dạy thay ghi
 * trước khi trường khai ngày nghỉ vẫn còn trong dữ liệu nhưng không tính.
 */
function countPeriods(
  context: SubstitutionContext,
  prepared: PreparedRequest,
  dates: readonly string[],
): Map<number, number> {
  const counts = new Map<number, number>();
  const add = (staffId: number) => counts.set(staffId, (counts.get(staffId) ?? 0) + 1);
  for (const date of dates) {
    for (const slot of prepared.slotsOn(date)) {
      if (!prepared.isOnLeave(slot.staffId, date, slot.session)) add(slot.staffId);
    }
  }
  const inRange = new Set(dates.filter((date) => !isHoliday(date, context.holidays)));
  for (const item of context.substitutions) {
    if (inRange.has(item.date)) add(item.substituteStaffId);
  }
  return counts;
}

/**
 * Danh sách người dạy thay được, tốt nhất đứng đầu: cùng môn, cùng tổ, đang dạy lớp đó,
 * ít tiết hơn trong ngày rồi trong tuần, cuối cùng theo tên. Người không nhận được
 * (xem `canSubstitute`) không có trong danh sách.
 */
export function suggestSubstitutes(
  context: SubstitutionContext,
  request: SubstitutionRequest,
): SubstituteSuggestion[] {
  const prepared = prepare(context, request);
  if ("code" in prepared) return [];

  const { slot, semesterId } = prepared;
  // Môn của tiết tra thẳng theo id: tiết đã công bố vẫn dạy dù phân công của nó đã hết hạn.
  const subjectId =
    context.assignments.find((item) => item.id === slot.assignmentId)?.subjectId ?? null;
  const assignments = context.assignments.filter(
    (item) => item.semesterId === semesterId && isAssignmentActive(item, request.date),
  );
  const departmentId =
    context.staff.find((person) => person.id === slot.staffId)?.departmentId ?? null;

  const staffOf = (rows: readonly { staffId: number }[]) => rows.map((row) => row.staffId);
  const subjectStaff = new Set([
    ...staffOf(context.staffSubjects.filter((row) => row.subjectId === subjectId)),
    ...staffOf(assignments.filter((row) => row.subjectId === subjectId)),
  ]);
  const classStaff = new Set(staffOf(assignments.filter((row) => row.classId === slot.classId)));
  const dayCounts = countPeriods(context, prepared, [request.date]);
  const weekCounts = countPeriods(context, prepared, weekDates(request.date));

  const className = nameLookup(context.classes, "Lớp")(slot.classId);
  const subjectName = subjectId === null ? "" : nameLookup(context.subjects, "Môn")(subjectId);

  return context.staff
    .filter((person) => prepared.blocksFor(person).length === 0)
    .map((person): SubstituteSuggestion => {
      const sameSubject = subjectStaff.has(person.id);
      const sameDepartment = departmentId !== null && person.departmentId === departmentId;
      const teachesClass = classStaff.has(person.id);
      const periodsInDay = dayCounts.get(person.id) ?? 0;
      const periodsInWeek = weekCounts.get(person.id) ?? 0;
      const reasons: string[] = [];
      if (sameSubject) reasons.push(`Cùng môn ${subjectName}`);
      if (sameDepartment) reasons.push("Cùng tổ chuyên môn");
      if (teachesClass) reasons.push(`Đang dạy lớp ${className}`);
      reasons.push(
        periodsInDay === 0
          ? `Không có tiết trong ngày, ${periodsInWeek} tiết trong tuần`
          : `Có ${periodsInDay} tiết trong ngày, ${periodsInWeek} tiết trong tuần`,
      );
      return {
        staffId: person.id,
        fullName: person.fullName,
        sameSubject,
        sameDepartment,
        teachesClass,
        periodsInDay,
        periodsInWeek,
        reasons,
      };
    })
    .sort(
      (a, b) =>
        Number(b.sameSubject) - Number(a.sameSubject) ||
        Number(b.sameDepartment) - Number(a.sameDepartment) ||
        Number(b.teachesClass) - Number(a.teachesClass) ||
        a.periodsInDay - b.periodsInDay ||
        a.periodsInWeek - b.periodsInWeek ||
        compareVietnameseNames(a.fullName, b.fullName) ||
        a.staffId - b.staffId,
    );
}
