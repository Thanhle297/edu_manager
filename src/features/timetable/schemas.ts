/** Dữ liệu gửi lên của trang thời khóa biểu, dùng chung cho trình duyệt và Server Action. */
import { z } from "zod";

import { isValidDate, type VersionStatus } from "@/domain";

const INVALID = "Dữ liệu gửi lên không hợp lệ.";

export const VERSION_STATUS_LABELS: Record<VersionStatus, string> = {
  draft: "Bản nháp",
  published: "Đã công bố",
};

const id = z.int(INVALID).positive(INVALID);
const date = z.string(INVALID).refine(isValidDate, "Chưa chọn ngày hợp lệ.");
const name = z
  .string(INVALID)
  .trim()
  .min(1, "Chưa nhập tên bản.")
  .max(100, "Tối đa 100 ký tự.");

const cell = z.object(
  {
    weekday: z.int(INVALID).min(2, INVALID).max(7, INVALID),
    session: z.enum(["S", "C"], INVALID),
    period: z.int(INVALID).min(1, INVALID).max(20, INVALID),
  },
  INVALID,
);

/** Một tiết đã xếp, nhận biết bằng nội dung chứ không bằng id: gỡ ra rồi xếp lại thì id đổi. */
const lesson = z.object({ assignmentId: id, cell }, INVALID);
export type Lesson = z.infer<typeof lesson>;

/**
 * Một bước sửa TKB. Mỗi loại đã nói đủ trạng thái người dùng đang thấy ở ô nguồn (có đúng tiết đó)
 * và ô đích (trống, hoặc có đúng tiết kia), để máy chủ từ chối khi người khác vừa sửa.
 */
const slotChange = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("place"), lesson }),
    z.object({ kind: z.literal("remove"), lesson }),
    z.object({ kind: z.literal("move"), lesson, to: cell }),
    z.object({ kind: z.literal("swap"), first: lesson, second: lesson }),
  ],
  INVALID,
);
export type SlotChange = z.infer<typeof slotChange>;

export const changeSchema = z.object({ versionId: id, change: slotChange }, INVALID);

export const createVersionSchema = z.object({ semesterId: id, name, effectiveFrom: date }, INVALID);

export const duplicateVersionSchema = z.object({ sourceId: id, name, effectiveFrom: date }, INVALID);

// `expected` là những gì trang đang hiện, để trang cũ không ghi đè thay đổi của người khác.
export const updateVersionSchema = z.object(
  {
    id,
    name,
    effectiveFrom: date,
    expected: z.object({ name: z.string(INVALID), effectiveFrom: z.string(INVALID) }, INVALID),
  },
  INVALID,
);

/** `draftDigest` của bản nháp trang đang hiện. */
const expected = z.string(INVALID);

export const deleteVersionSchema = z.object({ id, expected }, INVALID);

export const publishSchema = z.object(
  {
    id,
    expected,
    /** Nguyên văn câu hỏi người dùng đã đồng ý; hệ quả đổi thì câu hỏi đổi và phải hỏi lại. */
    confirmed: z.string(INVALID).nullable(),
  },
  INVALID,
);

export const versionIdSchema = z.object({ id }, INVALID);
