import {
  addDays,
  cellLabel,
  compareCells,
  formatDate,
  type TimetableData,
  type TimetableIssue,
} from "@/domain";

/** Câu nêu một vấn đề của bản TKB: lời của `@/domain`, thêm tiết liên quan và cách sửa nếu cần. */
export function issueText(
  issue: TimetableIssue,
  { slots, assignments }: Pick<TimetableData, "slots" | "assignments">,
): string {
  if (issue.code === "assignment_inactive") {
    const cells = slots
      .filter((slot) => issue.slotIds.includes(slot.id))
      .sort(compareCells)
      .map(cellLabel);
    return `${issue.message}: ${cells.join("; ")}. Hãy gỡ các tiết này rồi xếp phân công còn hiệu lực vào, hoặc đổi ngày áp dụng của bản.`;
  }
  if (issue.code === "assignment_ending") {
    const toDate = assignments.find((item) => item.id === issue.assignmentId)?.toDate;
    if (toDate) return `${issue.message}, cần bản mới từ ngày ${formatDate(addDays(toDate, 1))}`;
  }
  return issue.message;
}
