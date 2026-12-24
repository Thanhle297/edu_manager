import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { backupDatabase, backupFileName } from "./backup";
import { departments, students } from "./schema";
import { createTestDb, type TestDb } from "./test-db";

let test: TestDb;
let directory: string;
beforeEach(() => {
  test = createTestDb({ seed: true });
  directory = path.join(test.directory, "backups");
});
afterEach(() => test.cleanup());

const NOW = new Date("2026-12-25T00:30:05Z");
const BACKUP = "edu-20261225-073005.db";

function rowCounts(client: Database.Database): Record<string, number> {
  const tables = client
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .pluck()
    .all() as string[];
  return Object.fromEntries(
    tables.map((name) => [name, client.prepare(`SELECT count(*) FROM "${name}"`).pluck().get()]),
  ) as Record<string, number>;
}

it("đặt tên theo giờ Việt Nam", () => {
  expect(backupFileName(NOW)).toBe(BACKUP);
  expect(backupFileName(new Date("2026-12-31T17:00:00Z"))).toBe("edu-20270101-000000.db");
});

describe("backupDatabase", () => {
  it("bản sao là một file duy nhất, mở được và đủ số dòng ở mọi bảng", async () => {
    // Kết nối của web vẫn mở và vừa ghi, dữ liệu mới còn nằm trong file WAL.
    test.db.insert(departments).values({ name: "Tổ vừa thêm" }).run();
    const { file, removed } = await backupDatabase({ source: test.file, directory, now: NOW });
    expect(path.basename(file)).toBe(BACKUP);
    expect(removed).toEqual([]);
    expect(readdirSync(directory)).toEqual([BACKUP]);
    expect(statSync(file).mode & 0o077).toBe(0);

    const copy = new Database(file, { readonly: true });
    try {
      expect(copy.pragma("integrity_check", { simple: true })).toBe("ok");
      const counts = rowCounts(copy);
      expect(counts).toEqual(rowCounts(test.db.$client));
      expect(counts.students).toBe(80);
      expect(counts.departments).toBe(6);
    } finally {
      copy.close();
    }
    // Web ghi tiếp bình thường sau khi sao lưu.
    test.db.update(students).set({ active: false }).run();
  });

  it("giữ 30 bản mới nhất và chỉ xóa file đúng mẫu tên", async () => {
    mkdirSync(directory);
    const old = Array.from(
      { length: 31 },
      (_, i) => `edu-202611${String(i + 1).padStart(2, "0")}-020000.db`,
    );
    const others = ["edu-goc.db", "edu-20261101-020000.db.txt", "truoc-khi-sua.db", "ghi-chu.txt"];
    for (const name of [...old, ...others]) writeFileSync(path.join(directory, name), "x");
    mkdirSync(path.join(directory, "edu-20250101-000000.db"));

    const { removed } = await backupDatabase({ source: test.file, directory, now: NOW });
    expect(removed.toSorted()).toEqual(old.slice(0, 2));
    const left = readdirSync(directory);
    expect(left).toEqual(expect.arrayContaining([...others, "edu-20250101-000000.db", BACKUP]));
    expect(left).toHaveLength(30 + others.length + 1);
  });

  it("nguồn hỏng thì báo lỗi, không xóa bản cũ, không để lại file dở", async () => {
    mkdirSync(directory);
    const old = Array.from(
      { length: 31 },
      (_, i) => `edu-202611${String(i + 1).padStart(2, "0")}-020000.db`,
    );
    for (const name of old) writeFileSync(path.join(directory, name), "x");
    const broken = path.join(test.directory, "hong.db");
    writeFileSync(broken, "không phải SQLite ".repeat(500));
    await expect(backupDatabase({ source: broken, directory, now: NOW })).rejects.toThrow();
    expect(readdirSync(directory).toSorted()).toEqual(old);
  });

  it("báo lỗi khi không có file nguồn, không tạo file mới", async () => {
    const source = path.join(test.directory, "khong-co.db");
    await expect(backupDatabase({ source, directory, now: NOW })).rejects.toThrow("Không tìm thấy");
    expect(readdirSync(test.directory)).not.toContain("khong-co.db");
  });

  it("hai lần sao lưu trong cùng một giây: đúng một bản được tạo và bản đó dùng được", async () => {
    const run = () => backupDatabase({ source: test.file, directory, now: NOW });
    const results = await Promise.allSettled([run(), run(), run()]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    for (const result of results) {
      if (result.status === "rejected") expect(String(result.reason)).toContain("đã tồn tại");
    }
    expect(readdirSync(directory)).toEqual([BACKUP]);
    const copy = new Database(path.join(directory, BACKUP), { readonly: true });
    expect(rowCounts(copy)).toEqual(rowCounts(test.db.$client));
    copy.close();
  });

  it("hai lần sao lưu chồng nhau ở hai giây khác nhau đều thành công", async () => {
    const later = new Date(NOW.getTime() + 1000);
    await Promise.all(
      [NOW, later].map((now) => backupDatabase({ source: test.file, directory, now })),
    );
    expect(readdirSync(directory)).toEqual([BACKUP, backupFileName(later)]);
  });

  it("không ghi đè bản đã có", async () => {
    await backupDatabase({ source: test.file, directory, now: NOW });
    await expect(backupDatabase({ source: test.file, directory, now: NOW })).rejects.toThrow(
      "đã tồn tại",
    );
    expect(readdirSync(directory)).toEqual([BACKUP]);
  });
});
