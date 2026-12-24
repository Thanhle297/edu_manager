import { createDb, databasePath } from "@/db/client";
import { loadScriptEnv } from "@/db/env";
import { runMigrations } from "@/db/migrate";

function main() {
  loadScriptEnv();
  const file = databasePath();
  const db = createDb(file);
  try {
    runMigrations(db);
    console.log(`Đã cập nhật cấu trúc cơ sở dữ liệu: ${file}`);
  } finally {
    db.$client.close();
  }
}

try {
  main();
} catch (error) {
  console.error(
    "Cập nhật cấu trúc cơ sở dữ liệu thất bại:",
    error instanceof Error ? error.message : error,
  );
  // Drizzle chỉ ghi câu lệnh hỏng trong `message`, lý do thật nằm ở `cause`.
  if (error instanceof Error && error.cause) console.error("Lý do:", error.cause);
  process.exitCode = 1;
}
