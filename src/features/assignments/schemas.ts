/** Dữ liệu gửi lên của trang Phân công, dùng chung cho trình duyệt và Server Action. */
import { z } from "zod";

import { isSupportedDate } from "@/lib/dates-input";

const INVALID = "Dữ liệu gửi lên không hợp lệ.";
const id = z.int(INVALID).positive(INVALID);

const staffId = z.int("Chưa chọn giáo viên.").positive("Chưa chọn giáo viên.");

const periodsPerWeek = z
  .number("Chưa nhập số tiết.")
  .positive("Số tiết phải lớn hơn 0.")
  .max(40, "Tối đa 40 tiết/tuần.")
  .multipleOf(0.5, "Số tiết là bội số của 0,5.");

/** Ô ngày để trống là "từ đầu" hoặc "đến hết học kỳ". */
const optionalDate = z
  .string(INVALID)
  .nullable()
  .transform((value) => value || null)
  .refine((value) => value === null || isSupportedDate(value), "Ngày không hợp lệ.");

/** Phân công như trang đang hiện, để không ghi đè thay đổi của người khác. */
const seen = z.object(
  {
    staffId: id,
    periodsPerWeek: z.number(INVALID),
    fromDate: z.string(INVALID).nullable(),
    toDate: z.string(INVALID).nullable(),
  },
  INVALID,
);

/** Nguyên văn câu hỏi người dùng đã đồng ý; hệ quả đổi thì câu hỏi đổi và phải hỏi lại. */
const confirmed = z.string(INVALID).nullable();

export const createSchema = z.object(
  {
    semesterId: id,
    classId: id,
    subjectId: id,
    staffId,
    periodsPerWeek,
    fromDate: optionalDate,
    toDate: optionalDate,
    /** `cellDigest` của ô lớp-môn trang đang hiện. */
    seen: z.string(INVALID),
  },
  INVALID,
);

export const updateSchema = z.object(
  { id, staffId, periodsPerWeek, fromDate: optionalDate, toDate: optionalDate, seen, confirmed },
  INVALID,
);

export const deleteSchema = z.object({ id, seen, confirmed }, INVALID);

export const replaceSchema = z.object(
  {
    semesterId: id,
    date: z.string(INVALID).refine(isSupportedDate, "Chưa chọn ngày hợp lệ."),
    changes: z
      .array(z.object({ assignmentId: id, staffId, seen }, INVALID), INVALID)
      .min(1, "Chưa chọn lớp nào để giao cho người khác.")
      .max(100, INVALID),
    confirmed,
  },
  INVALID,
);

export const copySchema = z.object({ semesterId: id, confirmed }, INVALID);
