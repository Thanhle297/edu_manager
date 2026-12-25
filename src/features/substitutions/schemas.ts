/** Kiểm tra dữ liệu nghỉ phép và dạy thay, dùng chung cho trình duyệt và Server Action. */
import { z } from "zod";

import { diffDays, isValidDate, type Session } from "@/domain";
import { confirmed, id, optionalId, optionalText } from "@/features/catalog/schemas";
import { isSupportedDate } from "@/lib/dates-input";

/** Chống gõ nhầm năm; nghỉ thai sản vẫn nằm trong khoảng này. */
export const MAX_LEAVE_DAYS = 366;

const INVALID = "Dữ liệu gửi lên không hợp lệ.";

export function leaveSessionLabel(session: Session | null): string {
  return session === null ? "Cả ngày" : session === "S" ? "Buổi sáng" : "Buổi chiều";
}

const date = z.string(INVALID).refine(isSupportedDate, "Chưa chọn ngày hợp lệ.");
const session = z.enum(["S", "C"], INVALID).nullable();

const leaveFields = {
  staffId: z.int("Chưa chọn người nghỉ.").positive("Chưa chọn người nghỉ."),
  fromDate: date,
  toDate: date,
  session,
};

function checkRange(
  { fromDate, toDate }: { fromDate: string; toDate: string },
  context: z.core.$RefinementCtx,
) {
  // Ngày sai định dạng đã có lỗi riêng.
  if (!isValidDate(fromDate) || !isValidDate(toDate)) return;
  const days = diffDays(fromDate, toDate) + 1;
  if (days >= 1 && days <= MAX_LEAVE_DAYS) return;
  context.addIssue({
    code: "custom",
    path: ["toDate"],
    message:
      days < 1
        ? "Ngày kết thúc không được trước ngày bắt đầu."
        : `Một đơn nghỉ dài tối đa ${MAX_LEAVE_DAYS} ngày.`,
  });
}

export const leavePreviewSchema = z.object(leaveFields, INVALID).superRefine(checkRange);

const reason = optionalText(200);
export const leaveFormSchema = z
  .object({ ...leaveFields, reason, confirmed }, INVALID)
  .superRefine(checkRange);

/** Đơn nghỉ mà giao diện đang thấy, để không ghi đè thay đổi của người khác. */
const seenLeave = z.object({ ...leaveFields, reason: z.string(INVALID).nullable() }, INVALID);
export type SeenLeave = z.infer<typeof seenLeave>;

/** Mã các lượt dạy thay đã nêu trong câu hỏi mà người dùng đồng ý (`fieldErrors.token`). */
const agreed = z.string(INVALID).optional();

export const saveLeaveSchema = z
  .object({ ...leaveFields, reason, id: optionalId, expected: seenLeave.nullable(), agreed }, INVALID)
  .superRefine(checkRange);

export const deleteLeaveSchema = z.object({ id, expected: seenLeave, agreed }, INVALID);

const lesson = { date, slotId: id };
export const lessonSchema = z.object(lesson, INVALID);

const seenSubstitution = z
  .object({ id, staffId: id, note: z.string(INVALID).nullable() }, INVALID)
  .nullable();

export const assignSchema = z.object(
  { ...lesson, staffId: id, note: optionalText(200), expected: seenSubstitution },
  INVALID,
);
export const unassignSchema = z.object({ ...lesson, expected: seenSubstitution }, INVALID);
