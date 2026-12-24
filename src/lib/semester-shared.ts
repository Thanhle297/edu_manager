/** Phần thuần của việc chọn học kỳ, dùng được ở cả máy chủ lẫn trình duyệt. */

export const SEMESTER_COOKIE = "hoc-ky";

export interface SelectedSemester {
  id: number;
  schoolYearId: number;
  number: number;
  /** Ví dụ "Học kỳ 2, năm học 2026-2027". */
  name: string;
  startDate: string;
  endDate: string;
  weeks: number;
  standardPeriods: number;
  isCurrent: boolean;
}

/**
 * Học kỳ theo giá trị cookie. Cookie thiếu hoặc không khớp học kỳ nào thì dùng học kỳ hiện tại, không
 * có học kỳ hiện tại thì dùng học kỳ bắt đầu muộn nhất. Trả `null` khi chưa có học kỳ nào.
 */
export function pickSemester(
  semesters: readonly SelectedSemester[],
  cookieValue: string | undefined,
): SelectedSemester | null {
  return (
    semesters.find((item) => String(item.id) === cookieValue) ??
    semesters.find((item) => item.isCurrent) ??
    [...semesters].sort((a, b) => b.startDate.localeCompare(a.startDate))[0] ??
    null
  );
}
