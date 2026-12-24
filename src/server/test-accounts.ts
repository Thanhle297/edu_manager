import "server-only";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { assertDevelopmentDatabase } from "@/db/dev-database";
import { staff } from "@/db/schema";
import { SEED_ACCOUNTS } from "@/db/seed-accounts";
import { createAuth } from "./auth";

/**
 * Tạo các tài khoản thử trong `SEED_ACCOUNTS`. Mật khẩu của chúng công khai trong mã nguồn, nên chỉ
 * chạy với cơ sở dữ liệu phát triển (xem `assertDevelopmentDatabase`). Cần `seedDatabase()` trước.
 */
export async function createTestAccounts(db: Db): Promise<void> {
  assertDevelopmentDatabase(db.$client.name);
  await insertTestAccounts(db);
}

/** Bản không kiểm tra đường dẫn, CHỈ dùng trong unit test với file tạm của `createTestDb()`. */
export async function insertTestAccounts(db: Db): Promise<void> {
  const auth = createAuth(db);
  for (const { email, password, name, role, staffCode } of Object.values(SEED_ACCOUNTS)) {
    const person = staffCode
      ? db.select({ id: staff.id }).from(staff).where(eq(staff.code, staffCode)).get()
      : undefined;
    if (staffCode && !person) throw new Error(`Không tìm thấy nhân sự ${staffCode}.`);
    await auth.api.createUser({
      body: { email, password, name, role, data: { staffId: person?.id ?? null } },
    });
  }
}
