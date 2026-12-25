import { groupBy } from "./collections";
import {
  addDays,
  formatDate,
  isDateInRange,
  sessionLabel,
  weekdayLabel,
  type DateRange,
} from "./dates";
import { nameLookup, staffNameLookup } from "./names";
import type {
  AssignmentDates,
  Named,
  SemesterRange,
  StaffName,
  TimetableCell,
  TimetableSlot,
  TimetableVersion,
} from "./types";
import { slotsNeeded } from "./workload";

export interface TimetableAssignment extends AssignmentDates {
  id: number;
  classId: number;
  subjectId: number;
  staffId: number;
  periodsPerWeek: number;
}

/** Dữ liệu của MỘT bản TKB; `slots` không được trộn nhiều bản. */
export interface TimetableData {
  slots: readonly TimetableSlot[];
  /** Phân công của học kỳ chứa bản TKB. */
  assignments: readonly TimetableAssignment[];
  classes: readonly Named[];
  staff: readonly StaffName[];
  subjects: readonly Named[];
  /**
   * Khoảng ngày bản này áp dụng, lấy từ `appliedDates`. Bỏ trống thì KHÔNG xét ngày của phân công:
   * chỉ dùng khi chắc rằng mọi phân công đều trọn học kỳ.
   */
  applied?: DateRange;
}

export interface Placement extends TimetableCell {
  assignmentId: number;
}

export type PlacementConflictCode =
  | "assignment_not_found"
  | "assignment_inactive"
  | "slot_not_found"
  | "class_busy"
  | "staff_busy"
  | "assignment_full";

export interface PlacementConflict {
  code: PlacementConflictCode;
  message: string;
  /** Ô đang gây xung đột, để giao diện tô sáng; null khi không do một ô cụ thể. */
  slotId: number | null;
}

export interface PlacementOptions {
  /** Các ô coi như đã gỡ ra, ví dụ ô sắp bị thay thế. */
  ignoreSlotIds?: readonly number[];
}

export interface RemainingPeriods {
  assignmentId: number;
  /** Số ô cần xếp, đã làm tròn lên. */
  requiredPeriods: number;
  placedPeriods: number;
  /** Số ô còn phải xếp, không âm. */
  remainingPeriods: number;
  /** Số ô xếp dư so với phân công, thường do phân công bị giảm sau khi xếp. */
  excessPeriods: number;
}

export type TimetableIssueCode =
  | "class_busy"
  | "staff_busy"
  | "assignment_mismatch"
  | "assignment_inactive"
  | "assignment_ending"
  | "over_assigned"
  | "under_assigned";

export interface TimetableIssue {
  code: TimetableIssueCode;
  /**
   * `error` phải sửa trước khi công bố; `warning` (còn tiết chưa xếp, phân công kết thúc giữa chừng)
   * chỉ cần hỏi lại.
   */
  severity: "error" | "warning";
  message: string;
  slotIds: number[];
  assignmentId: number | null;
}

/** Khóa của một ô trong tuần, dùng làm khóa cho Map. */
export function cellKey(cell: TimetableCell): string {
  return `${cell.weekday}-${cell.session}-${cell.period}`;
}

/** Tên ô, ví dụ "Thứ Hai, tiết 3 buổi sáng". */
export function cellLabel(cell: TimetableCell): string {
  return `${weekdayLabel(cell.weekday)}, tiết ${cell.period} buổi ${sessionLabel(cell.session)}`;
}

/** Lý do phân công chưa hoặc không còn hiệu lực vào ngày `date`; null là còn hiệu lực. */
function inactiveReason({ fromDate, toDate }: AssignmentDates, date: string): string | null {
  if (toDate !== null && toDate < date) {
    return `phân công đã kết thúc ngày ${formatDate(toDate)}, trước ngày áp dụng ${formatDate(date)}`;
  }
  if (fromDate !== null && fromDate > date) {
    return `phân công bắt đầu từ ngày ${formatDate(fromDate)}, sau ngày áp dụng ${formatDate(date)}`;
  }
  return null;
}

/** `adding` là xếp thêm một tiết mới, nên xét cả hiệu lực và số tiết còn lại của phân công. */
function checkCells(
  data: TimetableData,
  assignmentId: number,
  cells: readonly TimetableCell[],
  ignoreSlotIds: readonly number[],
  adding: boolean,
): PlacementConflict[][] {
  const assignment = data.assignments.find((item) => item.id === assignmentId);
  if (!assignment) {
    return cells.map(() => [
      { code: "assignment_not_found", message: "Không tìm thấy phân công này", slotId: null },
    ]);
  }

  const className = nameLookup(data.classes, "Lớp");
  const staffName = staffNameLookup(data.staff);
  const subjectName = nameLookup(data.subjects, "Môn");
  const lesson = `${subjectName(assignment.subjectId)} lớp ${className(assignment.classId)} của ${staffName(assignment.staffId)}`;

  const inactive = adding && data.applied ? inactiveReason(assignment, data.applied.from) : null;
  if (inactive) {
    return cells.map(() => [
      { code: "assignment_inactive", message: `${lesson}: ${inactive}`, slotId: null },
    ]);
  }

  const subjectOf = new Map(data.assignments.map((item) => [item.id, item.subjectId]));

  // Duyệt các ô một lần, chỉ giữ ô của đúng lớp hoặc đúng GV đang xếp.
  const classSlots = new Map<string, TimetableSlot>();
  const staffSlots = new Map<string, TimetableSlot>();
  let placed = 0;
  for (const slot of data.slots) {
    if (ignoreSlotIds.includes(slot.id)) continue;
    if (slot.assignmentId === assignmentId) placed += 1;
    if (slot.classId === assignment.classId) classSlots.set(cellKey(slot), slot);
    if (slot.staffId === assignment.staffId) staffSlots.set(cellKey(slot), slot);
  }
  const needed = slotsNeeded(assignment.periodsPerWeek);

  return cells.map((cell) => {
    const conflicts: PlacementConflict[] = [];
    const classSlot = classSlots.get(cellKey(cell));
    if (classSlot) {
      const subjectId = subjectOf.get(classSlot.assignmentId);
      const occupying = subjectId === undefined ? "" : ` ${subjectName(subjectId)}`;
      conflicts.push({
        code: "class_busy",
        message: `Lớp ${className(assignment.classId)} đã có tiết${occupying} của ${staffName(classSlot.staffId)} ở tiết này`,
        slotId: classSlot.id,
      });
    }
    const staffSlot = staffSlots.get(cellKey(cell));
    if (staffSlot) {
      conflicts.push({
        code: "staff_busy",
        message: `${staffName(assignment.staffId)} đang dạy lớp ${className(staffSlot.classId)} tiết này`,
        slotId: staffSlot.id,
      });
    }
    if (adding && placed >= needed) {
      conflicts.push({
        code: "assignment_full",
        message:
          placed > needed
            ? `Đang xếp dư ${placed - needed} tiết ${lesson} (đã xếp ${placed}, phân công ${needed})`
            : `Đã xếp đủ ${placed}/${needed} tiết ${lesson}`,
        slotId: null,
      });
    }
    return conflicts;
  });
}

/** Các lý do không đặt được một tiết của phân công vào ô; rỗng là đặt được. */
export function findPlacementConflicts(
  data: TimetableData,
  placement: Placement,
  options: PlacementOptions = {},
): PlacementConflict[] {
  const { assignmentId } = placement;
  return checkCells(data, assignmentId, [placement], options.ignoreSlotIds ?? [], true)[0];
}

/**
 * Kiểm tra một phân công với nhiều ô cùng lúc để tô lưới TKB, chỉ duyệt các ô hiện có một lần.
 * Khóa của kết quả là `cellKey(ô)`.
 */
export function findConflictsByCell(
  data: TimetableData,
  assignmentId: number,
  cells: readonly TimetableCell[],
  options: PlacementOptions = {},
): Map<string, PlacementConflict[]> {
  const conflicts = checkCells(data, assignmentId, cells, options.ignoreSlotIds ?? [], true);
  return new Map(cells.map((cell, index) => [cellKey(cell), conflicts[index]]));
}

const SLOT_NOT_FOUND: PlacementConflict = {
  code: "slot_not_found",
  message: "Không tìm thấy tiết này trong thời khóa biểu",
  slotId: null,
};

/**
 * Các lý do không chuyển được một tiết sang ô khác. Chuyển ô không làm tăng số tiết
 * nên không xét điều kiện "đã xếp đủ" và ngày hiệu lực của phân công.
 */
export function findMoveConflicts(
  data: TimetableData,
  slotId: number,
  target: TimetableCell,
): PlacementConflict[] {
  const slot = data.slots.find((item) => item.id === slotId);
  if (!slot) return [{ ...SLOT_NOT_FOUND }];
  return checkCells(data, slot.assignmentId, [target], [slotId], false)[0];
}

/** Các lý do không đổi chỗ được hai tiết; thông điệp nêu rõ ô bị vướng. */
export function findSwapConflicts(
  data: TimetableData,
  firstSlotId: number,
  secondSlotId: number,
): PlacementConflict[] {
  const first = data.slots.find((item) => item.id === firstSlotId);
  const second = data.slots.find((item) => item.id === secondSlotId);
  if (!first || !second) return [{ ...SLOT_NOT_FOUND }];
  if (cellKey(first) === cellKey(second)) return [];

  const ignored = [firstSlotId, secondSlotId];
  const check = (slot: TimetableSlot, target: TimetableCell) =>
    checkCells(data, slot.assignmentId, [target], ignored, false)[0].map((conflict) => ({
      ...conflict,
      message: `${cellLabel(target)}: ${conflict.message}`,
    }));
  return [...check(first, second), ...check(second, first)];
}

/** Số tiết cần xếp, đã xếp và còn lại của từng phân công, theo thứ tự `assignments`. */
export function remainingPeriods(
  assignments: readonly { id: number; periodsPerWeek: number }[],
  slots: readonly { assignmentId: number }[],
): RemainingPeriods[] {
  const placed = new Map<number, number>();
  for (const slot of slots) {
    placed.set(slot.assignmentId, (placed.get(slot.assignmentId) ?? 0) + 1);
  }
  return assignments.map((assignment) => {
    const requiredPeriods = slotsNeeded(assignment.periodsPerWeek);
    const placedPeriods = placed.get(assignment.id) ?? 0;
    return {
      assignmentId: assignment.id,
      requiredPeriods,
      placedPeriods,
      remainingPeriods: Math.max(0, requiredPeriods - placedPeriods),
      excessPeriods: Math.max(0, placedPeriods - requiredPeriods),
    };
  });
}

/**
 * Toàn bộ vấn đề của một bản TKB, dùng trước khi công bố. Lỗi đứng trước cảnh báo;
 * không còn phần tử `error` thì công bố được.
 */
export function listTimetableIssues(data: TimetableData): TimetableIssue[] {
  const className = nameLookup(data.classes, "Lớp");
  const staffName = staffNameLookup(data.staff);
  const subjectName = nameLookup(data.subjects, "Môn");
  const assignmentById = new Map(data.assignments.map((item) => [item.id, item]));
  const errors: TimetableIssue[] = [];
  const warnings: TimetableIssue[] = [];

  const slots = [...data.slots].sort(compareCells);
  const slotIds = (group: readonly TimetableSlot[]) => group.map((slot) => slot.id);

  for (const group of groupBy(slots, (slot) => `${cellKey(slot)}-${slot.classId}`).values()) {
    if (group.length < 2) continue;
    errors.push({
      code: "class_busy",
      severity: "error",
      message: `${cellLabel(group[0])}: lớp ${className(group[0].classId)} bị xếp ${group.length} tiết cùng lúc`,
      slotIds: slotIds(group),
      assignmentId: null,
    });
  }

  for (const group of groupBy(slots, (slot) => `${cellKey(slot)}-${slot.staffId}`).values()) {
    if (group.length < 2) continue;
    const classes = group.map((slot) => className(slot.classId)).join(", ");
    errors.push({
      code: "staff_busy",
      severity: "error",
      message: `${cellLabel(group[0])}: ${staffName(group[0].staffId)} bị xếp dạy cùng lúc các lớp ${classes}`,
      slotIds: slotIds(group),
      assignmentId: null,
    });
  }

  for (const slot of slots) {
    const assignment = assignmentById.get(slot.assignmentId);
    if (assignment?.classId === slot.classId && assignment.staffId === slot.staffId) continue;
    errors.push({
      code: "assignment_mismatch",
      severity: "error",
      message: `${cellLabel(slot)}: tiết của ${staffName(slot.staffId)} ở lớp ${className(slot.classId)} không khớp phân công`,
      slotIds: [slot.id],
      assignmentId: slot.assignmentId,
    });
  }

  const slotsByAssignment = groupBy(slots, (slot) => slot.assignmentId);
  for (const row of remainingPeriods(data.assignments, slots)) {
    const assignment = assignmentById.get(row.assignmentId)!;
    const lesson = `${subjectName(assignment.subjectId)} lớp ${className(assignment.classId)} (${staffName(assignment.staffId)})`;
    const ratio = `${row.placedPeriods}/${row.requiredPeriods}`;
    const common = {
      slotIds: slotIds(slotsByAssignment.get(row.assignmentId) ?? []),
      assignmentId: row.assignmentId,
    };

    if (data.applied) {
      const { from, to } = data.applied;
      const inactive = inactiveReason(assignment, from);
      if (inactive) {
        // Tiết của phân công này phải gỡ hết, nên không xét tiếp đang thiếu hay dư mấy tiết.
        if (row.placedPeriods > 0) {
          errors.push({
            code: "assignment_inactive",
            severity: "error",
            message: `${lesson} đang có ${row.placedPeriods} tiết nhưng ${inactive}`,
            ...common,
          });
        }
        continue;
      }
      if (row.placedPeriods > 0 && assignment.toDate !== null && assignment.toDate < to) {
        warnings.push({
          code: "assignment_ending",
          severity: "warning",
          message: `${lesson} có phân công kết thúc ngày ${formatDate(assignment.toDate)}, trong khi bản này áp dụng đến ${formatDate(to)}`,
          ...common,
        });
      }
    }

    if (row.excessPeriods > 0) {
      errors.push({
        code: "over_assigned",
        severity: "error",
        message: `${lesson} xếp dư ${row.excessPeriods} tiết so với phân công (${ratio})`,
        ...common,
      });
    } else if (row.remainingPeriods > 0) {
      warnings.push({
        code: "under_assigned",
        severity: "warning",
        message: `${lesson} còn ${row.remainingPeriods} tiết chưa xếp (${ratio})`,
        ...common,
      });
    }
  }

  return [...errors, ...warnings];
}

/** Thứ tự hiển thị: theo thứ, buổi sáng trước buổi chiều, rồi theo tiết. */
export function compareCells(a: TimetableCell, b: TimetableCell): number {
  if (a.weekday !== b.weekday) return a.weekday - b.weekday;
  if (a.session !== b.session) return a.session === "S" ? -1 : 1;
  return a.period - b.period;
}

/** Học kỳ chứa ngày `date`; nếu khai báo chồng nhau thì lấy học kỳ bắt đầu muộn hơn. */
export function semesterOn<S extends SemesterRange>(
  semesters: readonly S[],
  date: string,
): S | null {
  let found: S | null = null;
  for (const semester of semesters) {
    if (!isDateInRange(date, semester.startDate, semester.endDate)) continue;
    if (!found || semester.startDate > found.startDate) found = semester;
  }
  return found;
}

/**
 * Bản TKB áp dụng cho ngày `date`: bản đã công bố có `effectiveFrom` lớn nhất không vượt
 * quá `date`, thuộc học kỳ chứa `date`. Hai bản cùng ngày hiệu lực thì lấy bản tạo sau (id lớn hơn).
 */
export function activeVersion<V extends TimetableVersion>(
  versions: readonly V[],
  date: string,
  semesters: readonly SemesterRange[],
): V | null {
  const semester = semesterOn(semesters, date);
  if (!semester) return null;

  let found: V | null = null;
  let foundFrom = "";
  for (const version of versions) {
    const from = version.effectiveFrom;
    if (version.semesterId !== semester.id || version.status !== "published") continue;
    if (from === null || from > date) continue;
    if (!found || from > foundFrom || (from === foundFrom && version.id > found.id)) {
      found = version;
      foundFrom = from;
    }
  }
  return found;
}

/**
 * Khoảng ngày bản TKB áp dụng nếu được công bố: từ ngày hiệu lực đến hôm trước bản công bố kế tiếp
 * của cùng học kỳ, không có bản kế tiếp thì đến hết học kỳ.
 */
export function appliedDates(
  version: { semesterId: number; effectiveFrom: string },
  versions: readonly TimetableVersion[],
  semester: Pick<SemesterRange, "endDate">,
): DateRange {
  const from = version.effectiveFrom;
  let to = semester.endDate;
  for (const other of versions) {
    const next = other.effectiveFrom;
    if (other.semesterId !== version.semesterId || other.status !== "published") continue;
    if (next !== null && next > from && next <= to) to = addDays(next, -1);
  }
  return { from, to };
}
