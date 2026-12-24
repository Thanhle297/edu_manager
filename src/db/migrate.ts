import "server-only";
import path from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type { Db } from "./client";
import { REQUIRED_TRIGGERS } from "./triggers";

const MIGRATIONS_FOLDER = "drizzle";

/**
 * Chạy các migration còn thiếu.
 *
 * Drizzle bọc migration trong transaction, mà `PRAGMA foreign_keys` không có tác dụng trong đó. Khi
 * drizzle-kit dựng lại một bảng (tạo bảng mới, chép, xóa bảng cũ), khóa ngoại còn bật sẽ làm
 * CASCADE xóa luôn dữ liệu bảng con. Vì vậy tắt khóa ngoại trước, chạy xong thì kiểm tra lại.
 *
 * Việc dựng lại bảng cũng làm mất trigger, nên cuối cùng đối chiếu với `REQUIRED_TRIGGERS`.
 */
export function runMigrations(db: Db, migrationsFolder = path.resolve(MIGRATIONS_FOLDER)): void {
  const connection = db.$client;
  connection.pragma("foreign_keys = OFF");
  try {
    migrate(db, { migrationsFolder });
    const violations = connection.pragma("foreign_key_check") as unknown[];
    if (violations.length > 0) {
      throw new Error(`Migration để lại ${violations.length} dòng sai khóa ngoại.`);
    }
    const triggers = connection
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'")
      .pluck()
      .all();
    const missing = REQUIRED_TRIGGERS.filter((name) => !triggers.includes(name));
    if (missing.length > 0) {
      throw new Error(
        `Migration làm mất trigger ${missing.join(", ")}. Xem hướng dẫn trong src/db/triggers.ts.`,
      );
    }
  } finally {
    connection.pragma("foreign_keys = ON");
  }
}
