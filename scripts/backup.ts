import path from "node:path";
import { backupDatabase, DEFAULT_BACKUP_DIR, DEFAULT_KEEP } from "@/db/backup";
import { databasePath } from "@/db/client";
import { loadScriptEnv } from "@/db/env";

async function main() {
  loadScriptEnv();
  const directory = path.resolve(process.env.BACKUP_DIR || DEFAULT_BACKUP_DIR);
  const { file, removed } = await backupDatabase({ source: databasePath(), directory });
  console.log(`Đã sao lưu: ${file}`);
  if (removed.length > 0) {
    console.log(`Đã xóa ${removed.length} bản cũ, giữ ${DEFAULT_KEEP} bản gần nhất.`);
  }
}

main().catch((error: unknown) => {
  console.error("Sao lưu thất bại:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
