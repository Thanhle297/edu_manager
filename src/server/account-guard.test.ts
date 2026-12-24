import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { account, staff, user } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/test-db";
import { assertCanDeactivateStaff } from "./account-guard";
import { ForbiddenError, type Actor } from "./authz-core";

let test: TestDb;
let db: Db;
beforeAll(() => {
  test = createTestDb({ seed: true });
  db = test.db;
});
afterAll(() => test.cleanup());
beforeEach(() => {
  db.$client.exec("SAVEPOINT one_test");
  return () => {
    db.$client.exec("ROLLBACK TO one_test; RELEASE one_test");
  };
});

const staffIdOf = (code: string) =>
  db.select().from(staff).where(eq(staff.code, code)).get()!.id;

function addAdmin(id: string, staffId: number | null, { password = "bam" as string | null } = {}): Actor {
  const now = new Date();
  const email = `${id}@example.com`;
  db.insert(user)
    .values({ id, name: id, email, role: "admin", staffId, createdAt: now, updatedAt: now })
    .run();
  db.insert(account)
    .values({ id, accountId: id, providerId: "credential", userId: id, password, createdAt: now, updatedAt: now })
    .run();
  return { user: { id, name: id, email, role: "admin" }, staffId };
}

it("cho ngừng hoạt động nhân sự không có tài khoản, hoặc khi vẫn còn admin khác", () => {
  const actor = addAdmin("a", null);
  addAdmin("b", staffIdOf("GV18"));
  expect(() => assertCanDeactivateStaff(db, actor, staffIdOf("GV03"))).not.toThrow();
  expect(() => assertCanDeactivateStaff(db, actor, staffIdOf("GV18"))).not.toThrow();
});

it("không cho tự ngừng hoạt động hồ sơ của mình, kể cả khi còn admin khác", () => {
  const actor = addAdmin("a", staffIdOf("GV18"));
  addAdmin("b", null);
  expect(() => assertCanDeactivateStaff(db, actor, staffIdOf("GV18"))).toThrow(ForbiddenError);
});

it("không cho ngừng hoạt động admin cuối cùng còn dùng được, gọi được trong transaction", () => {
  const last = addAdmin("cuoi", staffIdOf("GV19"));
  // Admin không có mật khẩu và người thao tác đã mất quyền giữa chừng đều không tính.
  const actor = addAdmin("a", null, { password: null });
  expect(() =>
    db.transaction((tx) => {
      assertCanDeactivateStaff(tx, actor, last.staffId!);
      tx.update(staff).set({ active: false }).where(eq(staff.id, last.staffId!)).run();
    }),
  ).toThrow("ít nhất một tài khoản");
  expect(db.select().from(staff).where(eq(staff.id, last.staffId!)).get()?.active).toBe(true);
});
