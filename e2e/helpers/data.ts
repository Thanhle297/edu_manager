/**
 * Các spec dùng chung một cơ sở dữ liệu. Mỗi file spec gọi `test.beforeAll(resetData)` để bắt đầu từ
 * đúng dữ liệu mẫu, không phụ thuộc spec nào chạy trước.
 */
import Database from "better-sqlite3";

/** Đưa mọi bảng về như lúc vừa seed, theo bản sao do `start-server.mjs` tạo. Phiên đăng nhập cũng bị xóa. */
export function resetData(): void {
  const file = process.env.DATABASE_PATH!;
  const db = new Database(file, { fileMustExist: true });
  try {
    db.pragma("busy_timeout = 5000");
    // Hai pragma và ATTACH không có tác dụng bên trong transaction.
    db.pragma("foreign_keys = OFF");
    db.prepare("ATTACH ? AS seed").run(file.replace(/\.db$/, ".seed.db"));
    const tables = db
      .prepare("SELECT name FROM seed.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .pluck()
      .all() as string[];
    // Bộ đếm id tự tăng đứng cuối, vì thêm dòng vào bảng khác làm nó đổi.
    const ordered = [...tables, "sqlite_sequence"];
    db.transaction(() => {
      for (const table of ordered) {
        db.prepare(`DELETE FROM main."${table}"`).run();
        db.prepare(`INSERT INTO main."${table}" SELECT * FROM seed."${table}"`).run();
      }
    }).immediate();
  } finally {
    db.close();
  }
}
