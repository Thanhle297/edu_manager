/**
 * Kiểm tra quyền cho page và layout: chưa đăng nhập thì về `/dang-nhap`, không đủ quyền thì sang
 * trang "Bạn không có quyền". Layout không chạy lại khi chuyển trang phía client, nên mỗi page cũng
 * phải gọi một trong hai hàm này ở dòng đầu.
 */
import "server-only";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import {
  ForbiddenError,
  requireAdmin,
  requireStaff,
  UnauthenticatedError,
  type Actor,
  type StaffActor,
} from "@/server/authz";

export const LOGIN_PATH = "/dang-nhap";
export const FORBIDDEN_PATH = "/khong-co-quyen";

async function guard<T>(check: () => Promise<T>): Promise<T> {
  // Đánh dấu trang động trước khi đụng tới cơ sở dữ liệu, để `next build` không mở file dữ liệu.
  await connection();
  try {
    return await check();
  } catch (error) {
    if (error instanceof UnauthenticatedError) redirect(LOGIN_PATH);
    if (error instanceof ForbiddenError) redirect(FORBIDDEN_PATH);
    throw error;
  }
}

export function requireAdminPage(): Promise<Actor> {
  return guard(requireAdmin);
}

export function requireStaffPage(): Promise<StaffActor> {
  return guard(requireStaff);
}
