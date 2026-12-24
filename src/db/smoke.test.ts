import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

describe("better-sqlite3", () => {
  it("mở được cơ sở dữ liệu trong bộ nhớ và đọc lại dữ liệu", () => {
    const db = new Database(":memory:");
    try {
      db.exec("CREATE TABLE t (name TEXT NOT NULL)");
      db.prepare("INSERT INTO t (name) VALUES (?)").run("Nguyễn Văn Đức");
      expect(db.prepare("SELECT name FROM t").all()).toEqual([{ name: "Nguyễn Văn Đức" }]);
    } finally {
      db.close();
    }
  });
});
