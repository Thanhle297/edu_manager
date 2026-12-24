import { cpSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runMigrations } from "./migrate";
import { schoolYears, staffDuties } from "./schema";
import { createTestDb, type TestDb } from "./test-db";
import { REQUIRED_TRIGGERS } from "./triggers";

let test: TestDb;
afterEach(() => test.cleanup());

it("chạy lại không đổi gì, giữ dữ liệu và bật lại khóa ngoại", () => {
  test = createTestDb({ seed: true });
  const before = test.db.select().from(schoolYears).all();
  runMigrations(test.db);
  expect(test.db.select().from(schoolYears).all()).toEqual(before);
  expect(test.db.$client.pragma("foreign_keys", { simple: true })).toBe(1);
});

it("báo lỗi khi cơ sở dữ liệu có dòng sai khóa ngoại", () => {
  test = createTestDb();
  test.db.$client.pragma("foreign_keys = OFF");
  test.db.$client
    .prepare("INSERT INTO classes (school_year_id, grade, name) VALUES (99, 6, '6A')")
    .run();
  expect(() => runMigrations(test.db)).toThrow("sai khóa ngoại");
  expect(test.db.$client.pragma("foreign_keys", { simple: true })).toBe(1);
});

const BREAKPOINT = "\n--> statement-breakpoint\n";
const DROP_ALL = REQUIRED_TRIGGERS.map((name) => `DROP TRIGGER ${name};`).join(BREAKPOINT);

describe("trigger", () => {
  const triggersOf = () =>
    test.db.$client
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
      .pluck()
      .all();

  /** Thư mục migration gồm bản thật và thêm một migration dựng lại bảng, giống cách drizzle-kit viết. */
  function folderRebuilding(table: string, { before = "", after = "" } = {}): string {
    const folder = path.join(test.directory, `drizzle-${table}`);
    cpSync("drizzle", folder, { recursive: true });
    const createTable = test.db.$client
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
      .pluck()
      .get(table) as string;
    const statements = [
      "PRAGMA foreign_keys=OFF;",
      before,
      createTable.replace(table, `__new_${table}`),
      `INSERT INTO __new_${table} SELECT * FROM ${table};`,
      `DROP TABLE ${table};`,
      `ALTER TABLE __new_${table} RENAME TO ${table};`,
      after,
      "PRAGMA foreign_keys=ON;",
    ].filter(Boolean);
    writeFileSync(path.join(folder, "9999_rebuild.sql"), statements.join(BREAKPOINT));
    const journalFile = path.join(folder, "meta/_journal.json");
    const journal = JSON.parse(readFileSync(journalFile, "utf8"));
    journal.entries.push({ idx: 99, version: "6", when: Date.now() + 1e9, tag: "9999_rebuild", breakpoints: true });
    writeFileSync(journalFile, JSON.stringify(journal));
    return folder;
  }

  it("migration tạo đủ trigger trong danh sách", () => {
    test = createTestDb();
    expect(triggersOf()).toEqual([...REQUIRED_TRIGGERS].sort());
  });

  it.each([
    "staff_duties",
    "duty_types",
    "teaching_assignments",
    "timetable_versions",
    "timetable_slots",
    "substitutions",
  ])("dựng lại bảng %s mà quên trigger thì migration dừng, giữ nguyên dữ liệu", (table) => {
    test = createTestDb({ seed: true });
    const count = () => test.db.$client.prepare(`SELECT count(*) FROM ${table}`).pluck().get();
    const before = count();
    let failure: unknown;
    try {
      runMigrations(test.db, folderRebuilding(table));
    } catch (error) {
      failure = error;
    }
    expect(String((failure as Error).cause)).toContain("error in trigger");
    expect(count()).toBe(before);
    expect(triggersOf()).toHaveLength(REQUIRED_TRIGGERS.length);
  });

  it("báo lỗi khi migration bỏ trigger mà quên tạo lại", () => {
    test = createTestDb({ seed: true });
    const folder = folderRebuilding("duty_types", { before: DROP_ALL });
    expect(() => runMigrations(test.db, folder)).toThrow(
      /mất trigger staff_duties_homeroom_insert.*src\/db\/triggers\.ts/,
    );
  });

  it("làm theo hướng dẫn (bỏ trigger rồi tạo lại) thì dựng lại bảng được, không mất dữ liệu", () => {
    test = createTestDb({ seed: true });
    const duties = test.db.select().from(staffDuties).all();
    const folder = folderRebuilding("duty_types", {
      before: DROP_ALL,
      after: readFileSync("drizzle/0001_triggers.sql", "utf8"),
    });
    runMigrations(test.db, folder);
    expect(triggersOf()).toHaveLength(REQUIRED_TRIGGERS.length);
    expect(test.db.select().from(staffDuties).all()).toEqual(duties);
  });
});
