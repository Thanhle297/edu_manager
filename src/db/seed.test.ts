import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { holidayOn, teachingDays } from "@/domain";
import { loadHolidays } from "@/server/holidays";
import type { Db } from "./client";
import * as schema from "./schema";
import { seedDatabase } from "./seed";
import { SEED_WEEK_DATES } from "./seed-data";
import { createTestDb, type TestDb } from "./test-db";

let test: TestDb;
let db: Db;

beforeAll(() => {
  test = createTestDb({ seed: true });
  db = test.db;
});
afterAll(() => test.cleanup());

const all = {
  semester2: () => db.select().from(schema.semesters).where(eq(schema.semesters.number, 2)).get()!,
  classes: () => db.select().from(schema.classes).all(),
  assignments: () => db.select().from(schema.teachingAssignments).all(),
  slots: () => db.select().from(schema.timetableSlots).all(),
};

function sumBy<T>(rows: T[], key: (row: T) => string | number, value: (row: T) => number) {
  const totals = new Map<string | number, number>();
  for (const row of rows) totals.set(key(row), (totals.get(key(row)) ?? 0) + value(row));
  return totals;
}

describe("dữ liệu mẫu", () => {
  it("có đủ danh mục, nhân sự, học sinh", () => {
    const count = (table: Parameters<typeof db.$count>[0]) => db.$count(table);
    return Promise.all([
      expect(count(schema.schoolYears)).resolves.toBe(1),
      expect(count(schema.semesters)).resolves.toBe(2),
      expect(count(schema.classes)).resolves.toBe(8),
      expect(count(schema.subjects)).resolves.toBe(12),
      expect(count(schema.curriculum)).resolves.toBe(2 * 4 * 12),
      expect(count(schema.students)).resolves.toBe(80),
      expect(db.$count(schema.staff, eq(schema.staff.kind, "teacher"))).resolves.toBe(20),
      expect(db.$count(schema.staff, eq(schema.staff.kind, "boarding"))).resolves.toBe(4),
      expect(count(schema.boardingDuties)).resolves.toBe(5 * 8),
    ]);
  });

  it("phân công học kỳ 2 khớp chương trình ở mọi lớp, mọi môn", () => {
    const totals = sumBy(
      all.assignments(),
      (row) => `${row.classId}-${row.subjectId}`,
      (row) => row.periodsPerWeek,
    );
    const curriculum = db
      .select()
      .from(schema.curriculum)
      .where(eq(schema.curriculum.semesterNumber, 2))
      .all();
    for (const { id: classId, grade } of all.classes()) {
      for (const item of curriculum.filter((row) => row.grade === grade)) {
        expect(totals.get(`${classId}-${item.subjectId}`)).toBe(item.periodsPerWeek);
      }
    }
    expect(totals.size).toBe(8 * 12);
  });

  it("có môn chia nhiều GV, có GV vượt 20 tiết và GV thiếu tiết", () => {
    const teachers = sumBy(all.assignments(), (row) => `${row.classId}-${row.subjectId}`, () => 1);
    expect(Math.max(...teachers.values())).toBeGreaterThanOrEqual(3);
    const loads = [
      ...sumBy(all.assignments(), (row) => row.staffId, (row) => row.periodsPerWeek).values(),
    ];
    expect(loads.some((load) => load > 20)).toBe(true);
    expect(loads.some((load) => load < 20)).toBe(true);
  });

  it("TKB công bố xếp đủ số tiết của từng phân công, không trùng GV hay lớp", () => {
    const version = db.select().from(schema.timetableVersions).all();
    expect(version).toHaveLength(1);
    expect(version[0].status).toBe("published");
    const slots = all.slots();
    const placed = sumBy(slots, (row) => row.assignmentId, () => 1);
    for (const assignment of all.assignments()) {
      expect(placed.get(assignment.id)).toBe(assignment.periodsPerWeek);
    }
    const time = (row: (typeof slots)[number]) => `${row.weekday}${row.session}${row.period}`;
    expect(new Set(slots.map((row) => `${time(row)}-${row.classId}`)).size).toBe(slots.length);
    expect(new Set(slots.map((row) => `${time(row)}-${row.staffId}`)).size).toBe(slots.length);
    expect(slots.every((row) => row.period <= (row.session === "S" ? 5 : 4))).toBe(true);
  });

  it("lịch trực không trùng giờ dạy, nằm trong học kỳ 2, đúng loại phòng", () => {
    const { startDate, endDate } = all.semester2();
    const duties = db
      .select({ duty: schema.boardingDuties, shift: schema.boardingShifts, room: schema.boardingLocations })
      .from(schema.boardingDuties)
      .innerJoin(schema.boardingShifts, eq(schema.boardingShifts.id, schema.boardingDuties.shiftId))
      .innerJoin(
        schema.boardingLocations,
        eq(schema.boardingLocations.id, schema.boardingDuties.locationId),
      )
      .all();
    for (const { duty, shift, room } of duties) {
      expect(duty.date >= startDate && duty.date <= endDate).toBe(true);
      expect(room.kind).toBe(shift.kind);
      const weekday = new Date(`${duty.date}T00:00:00Z`).getUTCDay() + 1;
      const teaching = db
        .select({ start: schema.periodTimes.startTime, end: schema.periodTimes.endTime })
        .from(schema.timetableSlots)
        .innerJoin(
          schema.periodTimes,
          and(
            eq(schema.periodTimes.session, schema.timetableSlots.session),
            eq(schema.periodTimes.period, schema.timetableSlots.period),
          ),
        )
        .where(
          and(
            eq(schema.timetableSlots.staffId, duty.staffId),
            eq(schema.timetableSlots.weekday, weekday),
          ),
        )
        .all();
      expect(
        teaching.some((time) => time.start < shift.endTime && shift.startTime < time.end),
      ).toBe(false);
    }
  });

  it("ngày nghỉ nằm trong năm học, xếp theo ngày, không rơi vào tuần có lịch trực mẫu", () => {
    const holidays = db.transaction((tx) => loadHolidays(tx));
    expect(holidays.map((item) => item.name)).toEqual([
      "Tết Dương lịch",
      "Tết Nguyên đán",
      "Nghỉ lễ 30/4 và 1/5",
    ]);
    expect(loadHolidays(db)).toEqual(holidays);
    const year = db.select().from(schema.schoolYears).get()!;
    for (const { fromDate, toDate } of holidays) {
      expect(fromDate >= year.startDate && toDate <= year.endDate).toBe(true);
    }
    for (const date of [...SEED_WEEK_DATES, "2027-01-16"]) {
      expect(holidayOn(date, holidays)).toBeNull();
    }
    // 19 tuần lịch trừ đúng 2 tuần Tết và hai ngày 30/4, 1/5.
    const { startDate, endDate, weeks } = all.semester2();
    expect(teachingDays(startDate, endDate, holidays)).toBe(weeks * 6 - 2);
  });

  it("số học sinh đăng ký không vượt sức chứa phòng", () => {
    const enrollments = db.select().from(schema.boardingEnrollments).all();
    for (const room of db.select().from(schema.boardingLocations).all()) {
      const used = enrollments.filter(
        (row) => row.mealLocationId === room.id || row.sleepLocationId === room.id,
      ).length;
      expect(used).toBeGreaterThan(0);
      expect(used).toBeLessThanOrEqual(room.capacity);
    }
  });

  it("cho kết quả giống hệt nhau ở mỗi lần chạy", () => {
    const other = createTestDb({ seed: true });
    try {
      expect(other.db.select().from(schema.timetableSlots).all()).toEqual(all.slots());
      expect(other.db.select().from(schema.boardingDuties).all()).toEqual(
        db.select().from(schema.boardingDuties).all(),
      );
    } finally {
      other.cleanup();
    }
  });

  it("từ chối ghi vào cơ sở dữ liệu đã có dữ liệu", () => {
    expect(() => seedDatabase(db)).toThrow("đã có dữ liệu");
  });
});
