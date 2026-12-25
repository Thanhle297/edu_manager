/** Quy tắc nghiệp vụ thuần của phân công; `actions.ts` đọc dữ liệu rồi gọi vào đây. */
import {
  addDays,
  assignmentsOverlap,
  formatDate,
  isAssignmentActive,
  type AssignmentDates,
  type DateRange,
} from "@/domain";
import { classSubjectKey, rangeLabel, type AssignmentRow } from "./board";

interface Semester {
  startDate: string;
  endDate: string;
}

/** Lỗi của từng ô ngày; rỗng là hợp lệ. */
export function dateErrors(
  { fromDate, toDate }: AssignmentDates,
  semester: Semester,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const outside = `Ngày phải nằm trong học kỳ (${formatDate(semester.startDate)} - ${formatDate(semester.endDate)}).`;
  for (const [field, value] of [
    ["fromDate", fromDate],
    ["toDate", toDate],
  ] as const) {
    if (value !== null && (value < semester.startDate || value > semester.endDate)) {
      errors[field] = outside;
    }
  }
  if (fromDate !== null && toDate !== null && fromDate > toDate) {
    errors.toDate = "Ngày kết thúc phải từ ngày bắt đầu trở đi.";
  }
  return errors;
}

/** Phân công cùng lớp, môn, GV chồng ngày với phân công định ghi. */
export function findOverlap(
  rows: readonly AssignmentRow[],
  candidate: Omit<AssignmentRow, "id" | "periodsPerWeek">,
  excludeId?: number,
): AssignmentRow | undefined {
  return rows.find(
    (row) =>
      row.id !== excludeId &&
      row.classId === candidate.classId &&
      row.subjectId === candidate.subjectId &&
      row.staffId === candidate.staffId &&
      assignmentsOverlap(row, candidate),
  );
}

export const overlapMessage = (teacher: string, row: AssignmentDates) =>
  `${teacher} đã có phân công môn này của lớp trong thời gian trùng nhau (${rangeLabel(row).toLowerCase()}).`;

/** Lý do không đổi được giáo viên của phân công từ ngày `date`; `null` là được. */
export function replacementDateProblem(
  row: AssignmentDates,
  date: string,
  semester: Semester,
  label: string,
): string | null {
  const start = row.fromDate ?? semester.startDate;
  const end = row.toDate ?? semester.endDate;
  if (date <= start) {
    return `${label}: phân công bắt đầu ngày ${formatDate(start)} nên ngày đổi phải sau ngày đó. Nếu chỉ ghi nhầm giáo viên, hãy dùng "Sửa".`;
  }
  if (date > end) {
    return `${label}: phân công đã kết thúc ngày ${formatDate(end)}, trước ngày đổi ${formatDate(date)}.`;
  }
  return null;
}

/**
 * Phân công cùng lớp-môn của GV mới chồng ngày hoặc nối liền với khoảng `[date, to]` sắp giao thêm.
 * `rows` là các phân công của GV mới ở đúng lớp-môn đó.
 */
export function findTouching(
  rows: readonly AssignmentRow[],
  { from, to }: DateRange,
): AssignmentRow | undefined {
  const widened = { fromDate: addDays(from, -1), toDate: addDays(to, 1) };
  return rows.find((row) => assignmentsOverlap(row, widened));
}

/** Cách giao thêm một phân công cho GV nhận, xét các phân công cùng lớp-môn mà người đó đã có. */
export type Handover =
  /** Chưa có gì vướng: mở phân công mới. */
  | { kind: "open" }
  /** Đang dạy từ trước ngày đổi: đóng `current` vào hôm trước, mở một phân công gộp. */
  | { kind: "merge"; current: AssignmentRow }
  /** Phân công hiện có bắt đầu đúng ngày đổi: cộng thêm tiết vào chính nó. */
  | { kind: "add"; current: AssignmentRow }
  /** Đang dạy nhưng kết thúc khác ngày với phần sắp nhận nên không gộp được. */
  | { kind: "ends_differ"; current: AssignmentRow }
  /** Có phân công ở khoảng ngày khác, chồng hoặc nối liền phần sắp nhận. */
  | { kind: "touching"; other: AssignmentRow };

/** `own` là các phân công của GV nhận ở đúng lớp-môn của `row`; `date` là ngày đổi, nằm trong `row`. */
export function planHandover(
  row: AssignmentDates,
  own: readonly AssignmentRow[],
  date: string,
  semester: Semester,
): Handover {
  const to = row.toDate ?? semester.endDate;
  const current = own.find((item) => isAssignmentActive(item, date));
  // Đang dạy vào ngày đổi thì phần đã kết thúc trước đó không vướng gì, ví dụ phần vừa đóng do gộp.
  const others = current
    ? own.filter((item) => item !== current && item.fromDate !== null && item.fromDate > date)
    : own;
  const other = findTouching(others, { from: date, to });
  if (current && (current.toDate ?? semester.endDate) !== to) return { kind: "ends_differ", current };
  if (other) return { kind: "touching", other };
  if (!current) return { kind: "open" };
  return { kind: current.fromDate === date ? "add" : "merge", current };
}

/** `true` khi phân công không dạy trọn khoảng ngày bản TKB áp dụng. */
export function leavesUncovered(
  { fromDate, toDate }: AssignmentDates,
  applied: DateRange,
): boolean {
  return (fromDate !== null && fromDate > applied.from) || (toDate !== null && toDate < applied.to);
}

export interface CopyPlan {
  rows: { classId: number; subjectId: number; staffId: number; periodsPerWeek: number }[];
  /** Số phân công của học kỳ 1 bị bỏ qua, theo lý do. */
  skipped: { filled: number; inactive: number; notInCurriculum: number };
}

/** Chép phân công còn hiệu lực ngày cuối học kỳ nguồn sang học kỳ mới. */
export function planCopy(input: {
  source: readonly AssignmentRow[];
  sourceEndDate: string;
  /** Mọi phân công đã có của học kỳ đích. */
  existing: readonly { classId: number; subjectId: number }[];
  /** GV đang hoạt động. */
  activeStaff: ReadonlySet<number>;
  classes: readonly { id: number; grade: number }[];
  /** Chương trình của học kỳ đích. */
  curriculum: readonly { grade: number; subjectId: number; periodsPerWeek: number }[];
}): CopyPlan {
  const filled = new Set(input.existing.map((row) => classSubjectKey(row.classId, row.subjectId)));
  const grades = new Map(input.classes.map((item) => [item.id, item.grade]));
  const current = input.source.filter((row) => isAssignmentActive(row, input.sourceEndDate));
  const teachers = new Map<string, number>();
  for (const row of current) {
    const key = classSubjectKey(row.classId, row.subjectId);
    teachers.set(key, (teachers.get(key) ?? 0) + 1);
  }

  const plan: CopyPlan = { rows: [], skipped: { filled: 0, inactive: 0, notInCurriculum: 0 } };
  for (const { classId, subjectId, staffId, periodsPerWeek } of current) {
    const key = classSubjectKey(classId, subjectId);
    const required = input.curriculum.find(
      (row) => row.grade === grades.get(classId) && row.subjectId === subjectId,
    );
    if (filled.has(key)) plan.skipped.filled += 1;
    else if (!required) plan.skipped.notInCurriculum += 1;
    else if (!input.activeStaff.has(staffId)) plan.skipped.inactive += 1;
    else {
      plan.rows.push({
        classId,
        subjectId,
        staffId,
        // Chỉ một GV dạy thì theo chương trình mới; nhiều GV thì không biết chia lại thế nào.
        periodsPerWeek: teachers.get(key) === 1 ? required.periodsPerWeek : periodsPerWeek,
      });
    }
  }
  return plan;
}
