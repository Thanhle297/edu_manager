import { isDateInRange } from "./dates";
import type { AssignmentDates } from "./types";

// Ngày dạng YYYY-MM-DD so sánh theo chữ; chuỗi rỗng đứng trước mọi ngày.
const startOf = (assignment: AssignmentDates) => assignment.fromDate ?? "";

/** `true` khi phân công còn hiệu lực vào ngày `date`. Không xét ngày đó có thuộc học kỳ hay không. */
export function isAssignmentActive(assignment: AssignmentDates, date: string): boolean {
  return isDateInRange(date, startOf(assignment), assignment.toDate);
}

/**
 * `true` khi thời gian của hai phân công có ngày chung. Chỉ so ngày: nơi gọi tự chọn các phân công
 * cùng học kỳ, lớp, môn, giáo viên để so.
 */
export function assignmentsOverlap(a: AssignmentDates, b: AssignmentDates): boolean {
  return (
    (b.toDate === null || startOf(a) <= b.toDate) && (a.toDate === null || startOf(b) <= a.toDate)
  );
}
