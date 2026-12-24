import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";

export const DEFAULT_DATABASE_PATH = "data/dev.db";

/** Kết nối Drizzle; `$client` là đối tượng better-sqlite3 bên dưới. */
export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };
/** Tham số `tx` trong `db.transaction((tx) => ...)`. */
export type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Nhận cả kết nối lẫn transaction, dùng cho hàm được gọi ở cả hai nơi. */
export type DbExecutor = Db | DbTransaction;

/**
 * Đường dẫn tuyệt đối tới file cơ sở dữ liệu theo `DATABASE_PATH`. Khi chạy thật thì bắt buộc đặt
 * biến này: nếu lặng lẽ dùng `data/dev.db`, dữ liệu của trường sẽ nằm trong file mà `db:reset` được
 * phép xóa.
 */
export function databasePath(): string {
  const file = process.env.DATABASE_PATH || DEFAULT_DATABASE_PATH;
  // Đường dẫn chỉ biết lúc chạy; thiếu ghi chú này Turbopack gom cả dự án vào bản build.
  const absolute = path.resolve(/* turbopackIgnore: true */ file);
  if (process.env.NODE_ENV === "production" && absolute === path.resolve(DEFAULT_DATABASE_PATH)) {
    throw new Error(
      `Khi chạy thật (NODE_ENV=production) phải đặt DATABASE_PATH tới file riêng, ví dụ /var/lib/edu/edu.db. ${DEFAULT_DATABASE_PATH} chỉ dành cho máy phát triển.`,
    );
  }
  return absolute;
}

function openConnection(filePath: string): Database.Database {
  if (filePath !== ":memory:") mkdirSync(path.dirname(filePath), { recursive: true });
  const connection = new Database(filePath);
  // busy_timeout đặt trước vì chuyển sang WAL cũng cần khóa file.
  connection.pragma("busy_timeout = 5000");
  connection.pragma("journal_mode = WAL");
  connection.pragma("foreign_keys = ON");
  return connection;
}

/** Mở cơ sở dữ liệu ở đường dẫn bất kỳ (test, script). Nơi gọi tự đóng bằng `db.$client.close()`. */
export function createDb(filePath: string): Db {
  return drizzle(openConnection(filePath), { schema });
}

// `next dev` nạp lại module sau mỗi lần sửa code; giữ kết nối ở globalThis để không mở chồng thêm.
const globalForDb = globalThis as typeof globalThis & {
  __eduConnection?: Database.Database;
};
let instance: Db | undefined;

/**
 * Kết nối dùng chung của web. Mở ở lần gọi đầu tiên chứ không mở khi import, để `next build` và
 * test không đụng tới file cơ sở dữ liệu thật.
 */
export function getDb(): Db {
  if (!instance) {
    globalForDb.__eduConnection ??= openConnection(databasePath());
    instance = drizzle(globalForDb.__eduConnection, { schema });
  }
  return instance;
}
