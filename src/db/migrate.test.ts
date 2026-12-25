import { cpSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDb } from "./client";
import { runMigrations } from "./migrate";
import {
  leaves,
  schoolYears,
  staff,
  staffDuties,
  substitutions,
  timetableSlots,
} from "./schema";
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

describe("nâng cấp từ migration cũ", () => {
  /** Thư mục migration chỉ gồm các bản tới `last`. */
  function folderUpTo(last: string): string {
    const folder = path.join(test.directory, `drizzle-${last}`);
    cpSync("drizzle", folder, { recursive: true });
    const journalFile = path.join(folder, "meta/_journal.json");
    const journal = JSON.parse(readFileSync(journalFile, "utf8")) as { entries: { tag: string }[] };
    const index = journal.entries.findIndex(({ tag }) => tag === last);
    journal.entries = journal.entries.slice(0, index + 1);
    writeFileSync(journalFile, JSON.stringify(journal));
    return folder;
  }

  it("từ 0002: thêm ngày cho phân công và bảng ngày nghỉ mà không mất dòng nào", () => {
    test = createTestDb({ seed: true });
    // Thêm dữ liệu trỏ tới tiết TKB, để cả chuỗi phân công, tiết, dạy thay đều được kiểm tra.
    const slot = test.db.select().from(timetableSlots).limit(1).get()!;
    const helper = test.db.select().from(staff).all().find((person) => person.kind === "boarding")!;
    const { staffId, session, period } = slot;
    test.db.insert(leaves).values({ staffId, fromDate: "2027-01-11", toDate: "2027-01-11" }).run();
    test.db
      .insert(substitutions)
      .values({
        date: "2027-01-11",
        slotId: slot.id,
        session,
        period,
        absentStaffId: staffId,
        substituteStaffId: helper.id,
      })
      .run();

    const old = createDb(path.join(test.directory, "cu.db"));
    try {
      const client = old.$client;
      runMigrations(old, folderUpTo("0002_famous_tyrannus"));
      const tables = client
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '__*'",
        )
        .pluck()
        .all() as string[];
      const columnsOf = new Map(
        tables.map((table) => [
          table,
          (client.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name),
        ]),
      );
      expect(columnsOf.get("teaching_assignments")).not.toContain("from_date");
      expect(tables).not.toContain("school_holidays");

      // Chép dữ liệu mẫu vào file có cấu trúc cũ.
      client.pragma("foreign_keys = OFF");
      client.prepare("ATTACH ? AS mau").run(test.file);
      for (const [table, columns] of columnsOf) {
        client.exec(`INSERT INTO main.${table} (${columns}) SELECT ${columns} FROM mau.${table}`);
      }
      client.exec("DETACH mau");
      client.pragma("foreign_keys = ON");
      const readAll = () =>
        Object.fromEntries(
          [...columnsOf].map(([table, columns]) => [
            table,
            client.prepare(`SELECT ${columns} FROM ${table} ORDER BY rowid`).all(),
          ]),
        );
      const before = readAll();
      for (const table of ["teaching_assignments", "timetable_slots", "substitutions", "students"]) {
        expect(before[table].length, table).toBeGreaterThan(0);
      }

      runMigrations(old);

      expect(readAll()).toEqual(before);
      const count = (sql: string) => client.prepare(`SELECT count(*) FROM ${sql}`).pluck().get();
      expect(count("teaching_assignments WHERE from_date IS NULL AND to_date IS NULL")).toBe(
        before.teaching_assignments.length,
      );
      expect(count("school_holidays")).toBe(0);
      const triggers = client
        .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
        .pluck()
        .all();
      expect(triggers).toEqual([...REQUIRED_TRIGGERS].sort());
      expect(client.pragma("foreign_key_check")).toEqual([]);
      expect(client.pragma("integrity_check", { simple: true })).toBe("ok");
      // Khóa ngoại từ tiết TKB tới phân công vẫn hoạt động.
      expect(() => client.exec("DELETE FROM teaching_assignments")).toThrow("FOREIGN KEY");
    } finally {
      old.$client.close();
    }
  });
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
