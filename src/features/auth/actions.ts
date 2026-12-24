"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import { getDb } from "@/db/client";
import { semesters, staff, user } from "@/db/schema";
import { ActionError, runAction, type ActionResult } from "@/lib/action";
import { SEMESTER_COOKIE } from "@/lib/semester-shared";
import { getAuth, MIN_PASSWORD_LENGTH } from "@/server/auth";
import { requireAdmin } from "@/server/authz";
import {
  createAccountSchema,
  resetPasswordSchema,
  updateAccountSchema,
  userIdSchema,
} from "./schemas";

const ACCOUNTS_PATH = "/tai-khoan";

/** Better Auth chỉ kiểm tra nhân sự tồn tại và chưa có tài khoản, nên chặn người đã nghỉ ở đây. */
function assertActiveStaff(staffId: number): void {
  const person = getDb()
    .select({ active: staff.active })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  if (!person?.active) {
    const message = "Nhân sự này không tồn tại hoặc đã ngừng hoạt động.";
    throw new ActionError(message, { staffId: message });
  }
}

export async function createAccount(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { name, email, role, staffId, password } =
      createAccountSchema(MIN_PASSWORD_LENGTH).parse(input);
    if (staffId !== null) assertActiveStaff(staffId);
    await getAuth().api.createUser({
      body: { name, email, password, role, data: { staffId } },
      headers: await headers(),
    });
    revalidatePath(ACCOUNTS_PATH);
    return undefined;
  });
}

export async function updateAccount(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { userId, ...values } = updateAccountSchema.parse(input);
    const current = getDb()
      .select({ name: user.name, email: user.email, role: user.role, staffId: user.staffId })
      .from(user)
      .where(eq(user.id, userId))
      .get();
    if (!current) throw new ActionError("Tài khoản không tồn tại.");
    // Chỉ gửi trường thay đổi: giữ nguyên liên kết cũ thì không kiểm tra lại nhân sự đó.
    const data = Object.fromEntries(
      Object.entries(values).filter(([key, value]) => current[key as keyof typeof values] !== value),
    ) as Partial<typeof values>;
    if (Object.keys(data).length === 0) return undefined;
    if (typeof data.staffId === "number") assertActiveStaff(data.staffId);
    await getAuth().api.adminUpdateUser({ body: { userId, data }, headers: await headers() });
    revalidatePath(ACCOUNTS_PATH);
    return undefined;
  });
}

export async function lockAccount(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { userId } = userIdSchema.parse(input);
    await getAuth().api.banUser({ body: { userId }, headers: await headers() });
    revalidatePath(ACCOUNTS_PATH);
    return undefined;
  });
}

export async function unlockAccount(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { userId } = userIdSchema.parse(input);
    await getAuth().api.unbanUser({ body: { userId }, headers: await headers() });
    revalidatePath(ACCOUNTS_PATH);
    return undefined;
  });
}

export async function resetPassword(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    const actor = await requireAdmin();
    const { userId, password } = resetPasswordSchema(MIN_PASSWORD_LENGTH).parse(input);
    if (userId === actor.user.id) {
      throw new ActionError("Hãy dùng trang Đổi mật khẩu để đổi mật khẩu của chính bạn.");
    }
    const requestHeaders = await headers();
    await getAuth().api.setUserPassword({
      body: { userId, newPassword: password },
      headers: requestHeaders,
    });
    // Phiên đang mở không tự bị thu hồi khi đổi mật khẩu.
    await getAuth().api.revokeUserSessions({ body: { userId }, headers: requestHeaders });
    return undefined;
  });
}

export async function selectSemester(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const id = z.int("Học kỳ không hợp lệ.").positive("Học kỳ không hợp lệ.").parse(input);
    const found = getDb().select({ id: semesters.id }).from(semesters).where(eq(semesters.id, id)).get();
    if (!found) throw new ActionError("Học kỳ không tồn tại.");
    (await cookies()).set(SEMESTER_COOKIE, String(id), {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    revalidatePath("/", "layout");
    return undefined;
  });
}
