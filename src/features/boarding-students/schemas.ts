import { z } from "zod";

import { isValidDate, type AttendanceStatus } from "@/domain";

export const ATTENDANCE_LABELS: Record<AttendanceStatus, string> = {
  present: "Có mặt",
  excused: "Vắng có phép",
  unexcused: "Vắng không phép",
};

export const GENDER_LABELS = { male: "Nam", female: "Nữ" } as const;

export const PHONE_PATTERN = /^[0-9+(). -]{6,20}$/;
export const LIMITS = { code: 30, fullName: 100, dietNote: 200 } as const;

/** Giới hạn file nhập học sinh. */
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 2000;
export const IMPORT_PATH = "/ban-tru/hoc-sinh/nhap";

const id = z.number().int().positive();
/** Chỉ nhận năm 2000-2100, để phép cộng ngày không ra ngoài khoảng hỗ trợ. */
export function isSupportedDate(value: string): boolean {
  return isValidDate(value) && value >= "2000-01-01" && value <= "2100-12-31";
}

const date = z.string().refine(isSupportedDate, "Ngày không hợp lệ.");
const optionalDate = z
  .string()
  .refine((value) => value === "" || isSupportedDate(value), "Ngày không hợp lệ.");

export const studentSchema = z.object({
  id: id.nullable(),
  code: z.string().trim().min(1, "Chưa nhập mã học sinh.").max(LIMITS.code, "Mã quá dài."),
  fullName: z.string().trim().min(1, "Chưa nhập họ tên.").max(LIMITS.fullName, "Họ tên quá dài."),
  birthDate: optionalDate,
  gender: z.enum(["", "male", "female"], "Giới tính không hợp lệ."),
  classId: z.number("Chọn lớp.").int().positive("Chọn lớp."),
  parentPhone: z
    .string()
    .trim()
    .refine((value) => value === "" || PHONE_PATTERN.test(value), "Số điện thoại không hợp lệ."),
});
export type StudentValues = z.infer<typeof studentSchema>;

export const enrollmentSchema = z
  .object({
    id: id.nullable(),
    studentId: id,
    fromDate: date,
    /** Để trống là chưa có hạn. */
    toDate: optionalDate,
    weekdays: z
      .array(z.number().int().min(2).max(8))
      .min(1, "Chọn ít nhất một thứ.")
      .refine((days) => new Set(days).size === days.length, "Thứ bị lặp."),
    mealLocationId: id.nullable(),
    sleepLocationId: id.nullable(),
    dietNote: z.string().trim().max(LIMITS.dietNote, "Ghi chú quá dài."),
  })
  .refine((value) => value.toDate === "" || value.toDate >= value.fromDate, {
    path: ["toDate"],
    message: "Đến ngày phải sau hoặc bằng Từ ngày.",
  });
export type EnrollmentValues = z.infer<typeof enrollmentSchema>;

export const idSchema = z.object({ id });
export const activeSchema = z.object({ id, active: z.boolean() });

export const attendanceSchema = z.object({
  date,
  items: z
    .array(
      z.object({
        studentId: id,
        status: z.enum(["present", "excused", "unexcused"]),
        /** Id bản ghi nhìn thấy lúc tải trang; null là lúc đó chưa có ai điểm danh. */
        expected: id.nullable(),
      }),
    )
    .min(1, "Không có thay đổi nào để lưu.")
    .max(MAX_IMPORT_ROWS, "Danh sách quá dài.")
    .refine(
      (items) => new Set(items.map((item) => item.studentId)).size === items.length,
      "Danh sách có học sinh bị lặp.",
    ),
});
export type AttendanceValues = z.infer<typeof attendanceSchema>;
