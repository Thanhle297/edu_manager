/**
 * Bảo đảm trường không tự khóa mình ra khỏi hệ thống: luôn còn ít nhất một tài khoản BGH dùng được,
 * và không ai tự làm mất quyền truy cập của chính mình.
 */
import "server-only";
import { and, eq, isNotNull, isNull, ne, or } from "drizzle-orm";
import type { DbExecutor } from "@/db/client";
import { account, staff, user, type UserRole } from "@/db/schema";
import { ForbiddenError, type Actor } from "./authz-core";

/**
 * Báo lỗi nếu ngoài tài khoản `userId` không còn admin nào đăng nhập được, tức là có mật khẩu, không
 * bị khóa và không gắn với nhân sự đã ngừng hoạt động.
 */
function assertAnotherAdmin(db: DbExecutor, userId: string): void {
  const other = db
    .select({ id: user.id })
    .from(user)
    .innerJoin(
      account,
      and(
        eq(account.userId, user.id),
        eq(account.providerId, "credential"),
        isNotNull(account.password),
      ),
    )
    .leftJoin(staff, eq(staff.id, user.staffId))
    .where(
      and(
        ne(user.id, userId),
        eq(user.role, "admin"),
        eq(user.banned, false),
        or(isNull(user.staffId), eq(staff.active, true)),
      ),
    )
    .limit(1)
    .get();
  if (!other) {
    throw new ForbiddenError("Phải còn ít nhất một tài khoản Ban giám hiệu dùng được.");
  }
}

/** Gọi trước khi khóa tài khoản `userId`. */
export function assertCanBlockUser(db: DbExecutor, actor: Actor, userId: string): void {
  if (userId === actor.user.id) throw new ForbiddenError("Bạn không thể tự khóa tài khoản của mình.");
  const target = db.select({ role: user.role }).from(user).where(eq(user.id, userId)).get();
  if (target?.role === "admin") assertAnotherAdmin(db, userId);
}

/** Gọi trước khi đổi vai trò hoặc nhân sự gắn với tài khoản `userId`. */
export function assertCanChangeUser(
  db: DbExecutor,
  actor: Actor,
  userId: string,
  change: { role?: UserRole; staffId?: number | null },
): void {
  const target = db
    .select({ role: user.role, staffId: user.staffId })
    .from(user)
    .where(eq(user.id, userId))
    .get();
  if (!target) return;
  const { role, staffId } = { ...target, ...change };
  const isActive =
    staffId === null ||
    db.select({ active: staff.active }).from(staff).where(eq(staff.id, staffId)).get()?.active ===
      true;
  if (!isActive && userId === actor.user.id) {
    throw new ForbiddenError("Bạn không thể gắn tài khoản của mình với nhân sự đã ngừng hoạt động.");
  }
  if (target.role === "admin" && (role !== "admin" || !isActive)) assertAnotherAdmin(db, userId);
}

/**
 * Gọi trước khi đặt `staff.active = false` (T5), trong cùng transaction với câu UPDATE:
 *
 *     db.transaction((tx) => {
 *       assertCanDeactivateStaff(tx, actor, staffId);
 *       tx.update(staff).set({ active: false }).where(eq(staff.id, staffId)).run();
 *     }, { behavior: "immediate" });
 *
 * @throws {ForbiddenError} tự ngừng hoạt động hồ sơ của mình, hoặc đó là admin cuối cùng
 */
export function assertCanDeactivateStaff(db: DbExecutor, actor: Actor, staffId: number): void {
  if (staffId === actor.staffId) {
    throw new ForbiddenError("Bạn không thể ngừng hoạt động hồ sơ nhân sự của chính mình.");
  }
  const linked = db
    .select({ id: user.id, role: user.role })
    .from(user)
    .where(eq(user.staffId, staffId))
    .get();
  if (linked?.role === "admin") assertAnotherAdmin(db, linked.id);
}

/** Lý do không gắn được nhân sự vào tài khoản, hoặc `null` nếu gắn được. */
export function staffLinkProblem(
  db: DbExecutor,
  staffId: number,
  userId?: string,
): string | null {
  const person = db.select({ id: staff.id }).from(staff).where(eq(staff.id, staffId)).get();
  if (!person) return "Nhân sự không tồn tại.";
  const linked = db.select({ id: user.id }).from(user).where(eq(user.staffId, staffId)).get();
  return linked && linked.id !== userId ? "Nhân sự này đã có tài khoản khác." : null;
}
