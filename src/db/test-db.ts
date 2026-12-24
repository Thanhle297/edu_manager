/** Chỉ dùng trong test: cơ sở dữ liệu tạm, mỗi lần gọi một file riêng trong thư mục tạm hệ thống. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDb, type Db } from "./client";
import { runMigrations } from "./migrate";
import { seedDatabase } from "./seed";

export interface TestDb {
  db: Db;
  directory: string;
  file: string;
  cleanup: () => void;
}

export function createTestDb({ seed = false }: { seed?: boolean } = {}): TestDb {
  const directory = mkdtempSync(path.join(tmpdir(), "edu-test-"));
  const file = path.join(directory, "test.db");
  const db = createDb(file);
  runMigrations(db);
  if (seed) seedDatabase(db);
  return {
    db,
    directory,
    file,
    cleanup: () => {
      db.$client.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
