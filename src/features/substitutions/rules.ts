/** Phần thuần của nghỉ phép và dạy thay: ghép quy tắc trong `@/domain` thành dữ liệu cho trang. */
import {
  affectedDuties,
  affectedSlots,
  canSubstitute,
  compareCells,
  compareVietnameseNames,
  formatDate,
  holidayOn,
  isDateInRange,
  leaveCovers,
  nameLookup,
  periodTimeLookup,
  suggestSubstitutes,
  weekdayLabel,
  weekdayOf,
  type BoardingDuty,
  type Leave,
  type Session,
  type SubstituteStaff,
  type Substitution,
  type SubstitutionContext,
  type SubstitutionRequest,
  type VersionedSlot,
} from "@/domain";
import type { SchoolMoment } from "@/lib/now";

export interface SubstitutionRecord extends Substitution {
  id: number;
  absentStaffId: number;
  note: string | null;
}

/**
 * Như `SubstitutionContext`, thêm các cột cần để hiển thị. Lượt dạy thay và ca trực rơi vào ngày nghỉ của
 * trường không có ở đây: chúng vẫn nằm trong cơ sở dữ liệu nhưng không tính, bỏ ngày nghỉ thì tính lại.
 */
export interface BoardContext extends SubstitutionContext {
  staff: readonly (SubstituteStaff & { code: string })[];
  substitutions: readonly SubstitutionRecord[];
  duties: readonly BoardingDuty[];
}

export interface Person {
  staffId: number;
  code: string;
  fullName: string;
}

/** `uncovered` chưa có người, `review` có người nhưng cần xem lại, `covered` đã ổn. */
export type LessonStatus = "uncovered" | "review" | "covered";

/**
 * Cột mà một lượt dạy thay được tính vào khi tổng hợp; mỗi lượt thuộc đúng một cột:
 * - `taught`: ngày không sau hôm nay và không cần xem lại. Lượt đã diễn ra mà đơn nghỉ bị xóa sau đó
 *   vẫn thuộc cột này, vì người dạy thay đã dạy.
 * - `upcoming`: chưa tới ngày và không cần xem lại.
 * - `review`: cần xem lại nên chưa tính công.
 */
export type SubstitutionTally = "taught" | "upcoming" | "review";

/** Một tiết vắng giáo viên vào một ngày. Không chứa lý do nghỉ vì là thông tin riêng. */
export interface SubstitutionRow {
  key: string;
  date: string;
  slotId: number;
  session: Session;
  period: number;
  /** Ví dụ "08:05-08:50"; `null` khi chưa khai báo khung giờ. */
  time: string | null;
  className: string;
  subjectName: string;
  absent: Person;
  substitute: Person | null;
  substitutionId: number | null;
  note: string | null;
  status: LessonStatus;
  /** Lý do cần xem lại, chỉ có khi `status` là `review`. */
  warnings: string[];
  /** Cột tính công của lượt dạy thay; `null` khi chưa có người. */
  tally: SubstitutionTally | null;
  /** GV vắng còn đơn nghỉ phủ tiết này. */
  onLeave: boolean;
  /** Còn đơn nghỉ và tiết còn trong TKB áp dụng: là tiết vắng, gán được người dạy thay. */
  assignable: boolean;
}

/** `taught + upcoming + review` luôn bằng `assigned`. */
export interface SubstitutionCounts extends Record<SubstitutionTally, number> {
  /** Mọi lượt dạy thay đã phân. */
  assigned: number;
  /** Số tiết vắng, chỉ tính tiết còn đơn nghỉ. */
  missed: number;
  /** Trong số tiết vắng, số tiết chưa có người dạy thay. */
  uncovered: number;
}

export interface StaffSummary extends Person, SubstitutionCounts {}

const lessonKey = (date: string, slotId: number) => `${date}|${slotId}`;

interface LessonTime {
  date: string;
  session: Session;
  period: number;
}

/** Thứ tự hiển thị: theo ngày, sáng trước chiều, rồi theo tiết. */
export function compareLessons(a: LessonTime, b: LessonTime): number {
  return (
    a.date.localeCompare(b.date) || compareCells({ ...a, weekday: 0 }, { ...b, weekday: 0 })
  );
}

/**
 * Tiết đã diễn ra: qua ngày, hoặc trong hôm nay mà đã hết giờ. Tiết hôm nay chưa khai báo khung giờ
 * thì coi như chưa diễn ra.
 */
export function hasEnded(
  periodTimes: BoardContext["periodTimes"],
  { date, session, period }: LessonTime,
  now: SchoolMoment,
): boolean {
  if (date !== now.date) return date < now.date;
  const time = periodTimeLookup(periodTimes)(session, period);
  return time !== null && time.endTime <= now.time;
}

export function personLookup(staff: BoardContext["staff"]): (id: number) => Person {
  const people = new Map(staff.map((person) => [person.id, person]));
  return (id) => {
    const person = people.get(id);
    return { staffId: id, code: person?.code ?? "", fullName: person?.fullName ?? `Nhân sự #${id}` };
  };
}

/** Hai đơn nghỉ của cùng một người có chung buổi nào không. */
export function leavesOverlap(a: Leave, b: Leave): boolean {
  return (
    a.fromDate <= b.toDate &&
    b.fromDate <= a.toDate &&
    (a.session === null || b.session === null || a.session === b.session)
  );
}

/** Phần của đơn nghỉ nằm trong khoảng ngày; đơn ngoài khoảng cho `fromDate` sau `toDate`. */
export function clampLeave<L extends Leave>(leave: L, from: string, to: string): L {
  return {
    ...leave,
    fromDate: leave.fromDate > from ? leave.fromDate : from,
    toDate: leave.toDate < to ? leave.toDate : to,
  };
}

/** Các lượt dạy thay cho `staffId` trước đây thuộc đơn nghỉ mà nay không còn đơn nào phủ. */
export function releasedSubstitutions<R extends SubstitutionRecord>(
  records: readonly R[],
  staffId: number,
  before: readonly Leave[],
  after: readonly Leave[],
): R[] {
  const covered = (leaves: readonly Leave[], item: R) =>
    leaves.some((leave) => leave.staffId === staffId && leaveCovers(leave, item.date, item.session));
  return records.filter(
    (item) => item.absentStaffId === staffId && covered(before, item) && !covered(after, item),
  );
}

/** Các lượt mà chính người xin nghỉ đang được phân dạy thay đúng lúc nghỉ. */
export function clashingSubstitutions<R extends SubstitutionRecord>(
  records: readonly R[],
  leave: Leave,
): R[] {
  return records.filter(
    (item) =>
      item.substituteStaffId === leave.staffId && leaveCovers(leave, item.date, item.session),
  );
}

/** Bỏ lượt đang có của tiết này ra, để xét người khác (hoặc xét lại chính người đó). */
export function withoutLesson(context: BoardContext, { date, slotId }: SubstitutionRequest) {
  return {
    ...context,
    substitutions: context.substitutions.filter(
      (item) => item.date !== date || item.slotId !== slotId,
    ),
  };
}

/**
 * Thu dữ liệu về một ngày để gọi `canSubstitute` nhiều lần cho nhanh. Không dùng cho
 * `suggestSubstitutes` vì hàm đó đếm tiết cả tuần.
 */
export function dayContext(context: BoardContext, date: string): BoardContext {
  const weekday = weekdayOf(date);
  return {
    ...context,
    slots: context.slots.filter((slot) => slot.weekday === weekday),
    substitutions: context.substitutions.filter((item) => item.date === date),
    duties: context.duties.filter((duty) => duty.date === date),
  };
}

/**
 * Lý do một người không nhận được tiết này. Ngày đã qua thì cho ghi bù cả người nay đã ngừng hoạt
 * động, vì hôm đó họ còn dạy.
 */
export function substituteBlocks(
  context: BoardContext,
  request: SubstitutionRequest,
  staffId: number,
  today: string,
): string[] {
  return canSubstitute(context, request, staffId)
    .blocks.filter((block) => block.code !== "inactive" || request.date >= today)
    .map((block) => block.message);
}

/** Người nhận được tiết này, tốt nhất đứng đầu; cùng quy tắc với `substituteBlocks`. */
export function rankSubstitutes(
  context: BoardContext,
  request: SubstitutionRequest,
  today: string,
): (Person & { reasons: string[] })[] {
  // `suggestSubstitutes` luôn loại người ngừng hoạt động, nên khi ghi bù phải coi họ như còn dạy.
  const staff =
    request.date < today
      ? context.staff.map((person) => ({ ...person, active: true }))
      : context.staff;
  const person = personLookup(context.staff);
  const inactive = new Set(context.staff.filter((item) => !item.active).map((item) => item.id));
  return suggestSubstitutes({ ...context, staff }, request).map(({ staffId, reasons }) => ({
    ...person(staffId),
    reasons: inactive.has(staffId) ? [...reasons, "Nay đã ngừng hoạt động"] : reasons,
  }));
}

/** Lý do không phân công dạy thay được khi hôm đó trường nghỉ; `null` là ngày thường. */
export function holidayProblem(
  { holidays }: Pick<BoardContext, "holidays">,
  date: string,
): string | null {
  const holiday = holidayOn(date, holidays);
  return holiday && `Ngày ${formatDate(date)} trường nghỉ (${holiday.name}) nên không cần dạy thay.`;
}

/**
 * Lý do không phân công dạy thay cho tiết này được, bất kể chọn ai. Việc tiết có thuộc bản TKB áp dụng
 * hay không thì `canSubstitute` đã xét.
 */
export function requestProblem(
  context: BoardContext,
  { date, slotId }: SubstitutionRequest,
): string | null {
  const holiday = holidayProblem(context, date);
  if (holiday) return holiday;
  const slot = context.slots.find((item) => item.id === slotId);
  if (!slot) return "Không tìm thấy tiết cần dạy thay.";
  const weekday = weekdayOf(date);
  if (weekday !== slot.weekday) {
    return `Ngày ${formatDate(date)} là ${weekdayLabel(weekday)}, còn tiết này học vào ${weekdayLabel(slot.weekday)}.`;
  }
  const onLeave = context.leaves.some(
    (leave) => leave.staffId === slot.staffId && leaveCovers(leave, date, slot.session),
  );
  if (!onLeave) {
    const { fullName } = personLookup(context.staff)(slot.staffId);
    return `${fullName} không có đơn nghỉ phủ tiết này nên không cần dạy thay.`;
  }
  return null;
}

/**
 * Mọi tiết vắng giáo viên trong khoảng ngày: tiết bị ảnh hưởng bởi đơn nghỉ, cộng với lượt dạy thay
 * đã ghi mà nay không còn khớp đơn nghỉ hoặc TKB. `context` phải phủ `from`..`to`.
 */
export function buildRows(
  context: BoardContext,
  from: string,
  to: string,
  now: SchoolMoment,
): SubstitutionRow[] {
  const lessons = new Map<string, { date: string; slot: VersionedSlot; assignable: boolean }>();
  for (const leave of context.leaves) {
    for (const item of affectedSlots(clampLeave(leave, from, to), context)) {
      lessons.set(lessonKey(item.date, item.slot.id), { ...item, assignable: true });
    }
  }
  const slots = new Map(context.slots.map((slot) => [slot.id, slot]));
  const records = new Map<string, SubstitutionRecord>();
  for (const record of context.substitutions) {
    const slot = slots.get(record.slotId);
    if (!slot || !isDateInRange(record.date, from, to)) continue;
    const key = lessonKey(record.date, record.slotId);
    records.set(key, record);
    if (!lessons.has(key)) lessons.set(key, { date: record.date, slot, assignable: false });
  }

  const person = personLookup(context.staff);
  const className = nameLookup(context.classes, "Lớp");
  const subjectName = nameLookup(context.subjects, "Môn");
  const subjectOf = new Map(context.assignments.map((item) => [item.id, item.subjectId]));
  const timeOf = periodTimeLookup(context.periodTimes);
  const days = new Map<string, BoardContext>();

  /** Tình trạng của lượt dạy thay đang có: lý do cần xem lại và cột tính công. */
  function review(record: SubstitutionRecord, onLeave: boolean) {
    const day = days.get(record.date) ?? dayContext(context, record.date);
    days.set(record.date, day);
    const blocks = substituteBlocks(
      withoutLesson(day, record),
      record,
      record.substituteStaffId,
      now.date,
    );
    const warnings = onLeave
      ? blocks
      : ["Giáo viên vắng không còn đơn nghỉ buổi này", ...blocks];
    let tally: SubstitutionTally;
    if (blocks.length > 0) tally = "review";
    else if (!onLeave) tally = hasEnded(context.periodTimes, record, now) ? "taught" : "review";
    else tally = record.date <= now.date ? "taught" : "upcoming";
    return { warnings, tally };
  }

  return [...lessons.entries()]
    .map(([key, { date, slot, assignable }]): SubstitutionRow => {
      const record = records.get(key);
      const time = timeOf(slot.session, slot.period);
      const subjectId = subjectOf.get(slot.assignmentId);
      const onLeave =
        assignable ||
        context.leaves.some(
          (leave) => leave.staffId === slot.staffId && leaveCovers(leave, date, slot.session),
        );
      const { warnings, tally } = record ? review(record, onLeave) : { warnings: [], tally: null };
      return {
        key,
        date,
        slotId: slot.id,
        session: slot.session,
        period: slot.period,
        time: time ? `${time.startTime}-${time.endTime}` : null,
        className: className(slot.classId),
        subjectName: subjectId === undefined ? "" : subjectName(subjectId),
        absent: person(slot.staffId),
        substitute: record ? person(record.substituteStaffId) : null,
        substitutionId: record?.id ?? null,
        note: record?.note ?? null,
        status: !record ? "uncovered" : warnings.length > 0 ? "review" : "covered",
        warnings,
        tally,
        onLeave,
        assignable,
      };
    })
    .sort(
      (a, b) =>
        compareLessons(a, b) ||
        a.className.localeCompare(b.className, "vi", { numeric: true }) ||
        a.slotId - b.slotId,
    );
}

/** Ca trực chưa diễn ra của người nghỉ trong khoảng ngày, mỗi lượt một lần. */
export function dutiesOnLeave(context: BoardContext, from: string, to: string): BoardingDuty[] {
  const found = new Map<number, BoardingDuty>();
  for (const leave of context.leaves) {
    for (const duty of affectedDuties(clampLeave(leave, from, to), context.duties, context.shifts)) {
      found.set(duty.id, duty);
    }
  }
  const startOf = new Map(context.shifts.map((shift) => [shift.id, shift.startTime]));
  return [...found.values()].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (startOf.get(a.shiftId) ?? "").localeCompare(startOf.get(b.shiftId) ?? "") ||
      a.id - b.id,
  );
}

const NO_COUNTS: SubstitutionCounts = {
  taught: 0,
  upcoming: 0,
  review: 0,
  assigned: 0,
  missed: 0,
  uncovered: 0,
};

/** Cộng lượt dạy thay và tiết vắng theo người, xếp theo tên, kèm dòng tổng. */
export function summarizeByStaff(rows: readonly SubstitutionRow[]): {
  staff: StaffSummary[];
  total: SubstitutionCounts;
} {
  const people = new Map<number, StaffSummary>();
  const total = { ...NO_COUNTS };
  const add = (person: Person, key: keyof SubstitutionCounts) => {
    const counts = people.get(person.staffId) ?? { ...person, ...NO_COUNTS };
    people.set(person.staffId, counts);
    counts[key] += 1;
    total[key] += 1;
  };
  for (const row of rows) {
    if (row.assignable) add(row.absent, "missed");
    if (row.substitute && row.tally) {
      add(row.substitute, "assigned");
      add(row.substitute, row.tally);
    } else {
      add(row.absent, "uncovered");
    }
  }
  return {
    staff: [...people.values()].sort(
      (a, b) => compareVietnameseNames(a.fullName, b.fullName) || a.staffId - b.staffId,
    ),
    total,
  };
}
