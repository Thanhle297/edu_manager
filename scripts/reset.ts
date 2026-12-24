import { createDb, databasePath } from "@/db/client";
import { loadScriptEnv } from "@/db/env";
import { runMigrations } from "@/db/migrate";
import { deleteDatabaseFiles } from "@/db/reset";
import { seedDatabase } from "@/db/seed";
import { createTestAccounts } from "@/server/test-accounts";

async function main() {
  loadScriptEnv();
  // Kiểm tra đường dẫn và xóa trước khi mở kết nối, để không đụng tới file ngoài phạm vi cho phép.
  const file = deleteDatabaseFiles(databasePath());
  const db = createDb(file);
  try {
    runMigrations(db);
    seedDatabase(db);
    await createTestAccounts(db);
    console.log(`Đã làm mới ${file} với dữ liệu mẫu và tài khoản thử (xem src/db/seed-accounts.ts).`);
  } finally {
    db.$client.close();
  }
}

main().catch((error: unknown) => {
  console.error("Làm mới cơ sở dữ liệu thất bại:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
