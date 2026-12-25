/** Phần thuần để hiển thị phân công, dùng ở cả máy chủ lẫn trình duyệt. */
import { addDays, formatDate, isAssignmentActive, type AssignmentDates } from "@/domain";

export interface AssignmentRow extends AssignmentDates {
  id: number;
  classId: number;
  subjectId: number;
  staffId: number;
  periodsPerWeek: number;
}

export const classSubjectKey = (classId: number, subjectId: number) => `${classId}-${subjectId}`;

/** Những gì trang đang hiện về một phân công, gửi kèm khi sửa để phát hiện người khác vừa đổi. */
export function seenOf({ staffId, periodsPerWeek, fromDate, toDate }: AssignmentRow) {
  return { staffId, periodsPerWeek, fromDate, toDate };
}

/** Dấu nhận biết nội dung một ô lớp-môn. */
export function cellDigest(rows: readonly AssignmentRow[]): string {
  return rows
    .map((row) => `${row.id}:${row.staffId}:${row.periodsPerWeek}:${row.fromDate}:${row.toDate}`)
    .sort()
    .join("|");
}

export type PeriodState = "active" | "ended" | "upcoming";

export const STATE_LABELS: Record<PeriodState, string> = {
  active: "Đang dạy",
  ended: "Đã kết thúc",
  upcoming: "Sắp bắt đầu",
};

export function stateAt(row: AssignmentDates, date: string): PeriodState {
  if (isAssignmentActive(row, date)) return "active";
  return row.fromDate !== null && row.fromDate > date ? "upcoming" : "ended";
}

export function rangeLabel({ fromDate, toDate }: AssignmentDates): string {
  const from = fromDate ? `Từ ${formatDate(fromDate)}` : "Từ đầu học kỳ";
  const to = toDate ? `đến ${formatDate(toDate)}` : "đến hết học kỳ";
  return `${from} ${to}`;
}

/** Ngày đầu tiên sau `date` mà các phân công của ô thay đổi; `null` là giữ nguyên đến hết học kỳ. */
export function nextChange(
  rows: readonly AssignmentDates[],
  date: string,
  endDate: string,
): string | null {
  const dates = rows
    .flatMap(({ fromDate, toDate }) => [fromDate, toDate && addDays(toDate, 1)])
    .filter((value): value is string => value !== null && value > date && value <= endDate)
    .sort();
  return dates[0] ?? null;
}

/** `25/01` */
export const shortDate = (date: string) => formatDate(date).slice(0, 5);
