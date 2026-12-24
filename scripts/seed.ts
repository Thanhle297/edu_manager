import { createDb, databasePath } from "@/db/client";
import { assertDevelopmentDatabase } from "@/db/dev-database";
import { loadScriptEnv } from "@/db/env";
import { seedDatabase } from "@/db/seed";
import { createTestAccounts } from "@/server/test-accounts";

async function main() {
  loadScriptEnv();
  // Kiểm tra trước khi mở kết nối, để không tạo file ở nơi không được phép.
  const file = assertDevelopmentDatabase(databasePath());
  const db = createDb(file);
  try {
    seedDatabase(db);
    await createTestAccounts(db);
    console.log(`Đã ghi dữ liệu mẫu và tài khoản thử (xem src/db/seed-accounts.ts): ${file}`);
  } finally {
    db.$client.close();
  }
}

main().catch((error: unknown) => {
  console.error("Ghi dữ liệu mẫu thất bại:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
