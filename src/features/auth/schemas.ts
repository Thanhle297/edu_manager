/** Kiểm tra dữ liệu biểu mẫu tài khoản, dùng chung cho trình duyệt và Server Action. */
import { z } from "zod";

export const USER_ROLE_LABELS = { admin: "Ban giám hiệu", teacher: "Giáo viên" } as const;

const MAX_PASSWORD_LENGTH = 128;
const INVALID_DATA = "Dữ liệu gửi lên không hợp lệ.";

const name = z.string().trim().min(1, "Chưa nhập họ tên.").max(100, "Họ tên quá dài.");
const email = z.string().trim().toLowerCase().pipe(z.email("Email không hợp lệ."));
const role = z.enum(["admin", "teacher"], "Vai trò không hợp lệ.");
const staffId = z.int("Nhân sự không hợp lệ.").positive("Nhân sự không hợp lệ.").nullable();
const userId = z.string("Tài khoản không hợp lệ.").min(1, "Tài khoản không hợp lệ.");

/** Độ dài tối thiểu lấy từ `MIN_PASSWORD_LENGTH` của máy chủ. */
export const passwordSchema = (minLength: number) =>
  z
    .string()
    .min(minLength, `Mật khẩu cần ít nhất ${minLength} ký tự.`)
    .max(MAX_PASSWORD_LENGTH, "Mật khẩu quá dài.");

const teacherNeedsStaff = {
  check: (value: { role: "admin" | "teacher"; staffId: number | null }) =>
    value.role !== "teacher" || value.staffId !== null,
  params: { message: "Tài khoản giáo viên cần gắn với một nhân sự.", path: ["staffId"] },
};

export const accountSchema = z
  .object({ name, email, role, staffId }, INVALID_DATA)
  .refine(teacherNeedsStaff.check, teacherNeedsStaff.params);

export const createAccountSchema = (minLength: number) =>
  z
    .object({ name, email, role, staffId, password: passwordSchema(minLength) }, INVALID_DATA)
    .refine(teacherNeedsStaff.check, teacherNeedsStaff.params);

export const updateAccountSchema = z
  .object({ userId, name, email, role, staffId }, INVALID_DATA)
  .refine(teacherNeedsStaff.check, teacherNeedsStaff.params);

export const userIdSchema = z.object({ userId }, INVALID_DATA);

export const resetPasswordSchema = (minLength: number) =>
  z.object({ userId, password: passwordSchema(minLength) }, INVALID_DATA);

export const changePasswordSchema = (minLength: number) =>
  z
    .object({
      currentPassword: z.string().min(1, "Chưa nhập mật khẩu hiện tại."),
      newPassword: passwordSchema(minLength),
      confirmPassword: z.string().min(1, "Chưa nhập lại mật khẩu mới."),
    }, INVALID_DATA)
    .refine((value) => value.newPassword === value.confirmPassword, {
      message: "Mật khẩu nhập lại không khớp.",
      path: ["confirmPassword"],
    });

export type AccountValues = z.infer<typeof accountSchema>;
