import "server-only";
import { headers } from "next/headers";
import { getDb } from "@/db/client";
import { getAuth } from "./auth";
import {
  checkCanMarkAttendance,
  findVisibleStudentIds,
  resolveAdmin,
  resolveStaff,
  type Actor,
  type SessionLike,
  type StaffActor,
} from "./authz-core";

export { assertCanDeactivateStaff } from "./account-guard";
export { ForbiddenError, UnauthenticatedError } from "./authz-core";
export type { Actor, CurrentUser, StaffActor } from "./authz-core";

async function currentSession(): Promise<SessionLike> {
  return getAuth().api.getSession({
    headers: await headers(),
    query: { disableCookieCache: true },
  });
}

/**
 * Bắt buộc là BGH. Gọi ở dòng đầu của mọi hàm trong `queries.ts`, `actions.ts` và mọi route quản
 * trị; kiểm tra ở layout hay `proxy.ts` không thay được.
 *
 * @throws {UnauthenticatedError} chưa đăng nhập
 * @throws {ForbiddenError} không phải admin, tài khoản bị khóa hoặc nhân sự ngừng hoạt động
 */
export async function requireAdmin(): Promise<Actor> {
  return resolveAdmin(getDb(), await currentSession());
}

/**
 * Bắt buộc có hồ sơ nhân sự đang hoạt động, bất kể vai trò. Admin không gắn nhân sự bị từ chối.
 * Truy vấn cho GV phải lọc theo `staffId` trả về ở đây, không nhận từ client.
 *
 * @throws {UnauthenticatedError} chưa đăng nhập
 * @throws {ForbiddenError} chưa gắn nhân sự, tài khoản bị khóa hoặc nhân sự ngừng hoạt động
 */
export async function requireStaff(): Promise<StaffActor> {
  return resolveStaff(getDb(), await currentSession());
}

/** Nhân sự có được điểm danh học sinh này vào ngày `date` (`YYYY-MM-DD`) không. */
export function canMarkAttendance(staffId: number, studentId: number, date: string): boolean {
  return checkCanMarkAttendance(getDb(), staffId, studentId, date);
}

/** Mọi học sinh mà nhân sự được xem và điểm danh vào ngày `date`, xếp theo id. */
export function visibleStudentIds(staffId: number, date: string): number[] {
  return findVisibleStudentIds(getDb(), staffId, date);
}
