import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import {
  boardingDuties,
  leaves,
  schoolHolidays,
  schoolYears,
  semesters,
  staff,
  teachingAssignments,
} from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/test-db";
import { getAssignmentBoard } from "@/features/assignments/queries";
import { getWeekBoard } from "@/features/boarding-duty/queries";
import { getMealReport } from "@/features/boarding-students/queries";
import { getSubstitutionBoard } from "@/features/substitutions/queries";
import type { SelectedSemester } from "@/lib/semester-shared";
import { getDashboard } from "./queries";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db/client", async (original) => ({
  ...(await original<typeof import("@/db/client")>()),
  getDb: () => state.db,
}));
vi.mock("@/server/authz", () => ({ requireAdmin: async () => ({}) }));

const WED = "2027-01-13";

let temp: TestDb;
let db: Db;

const selected = (): SelectedSemester => {
  const row = db.select().from(semesters).where(eq(semesters.number, 2)).get()!;
  return { ...row, name: "Học kỳ 2, năm học 2026-2027" };
};

beforeEach(() => {
  process.env.E2E_TODAY = WED;
  temp = createTestDb({ seed: true });
  db = temp.db;
  state.db = db;
});
afterEach(() => {
  delete process.env.E2E_TODAY;
  temp.cleanup();
});

it("nêu tiết chưa có người, ô trực trống và suất ăn hôm nay", async () => {
  const before = await getDashboard(selected());
  expect(before.problemLessons).toEqual([]);
  // Ca ăn có 2 phòng, ca ngủ có 4 phòng.
  expect(before.duties).toHaveLength(6);
  expect(before.duties.every((cell) => cell.people.length > 0)).toBe(true);
  expect(before.meals.total.meals).toBeGreaterThan(0);
});

it("ngày nghỉ thì nêu tên, không có tiết, ca trực hay suất ăn", async () => {
  const { id } = db.select().from(schoolYears).get()!;
  db.insert(schoolHolidays)
    .values({ schoolYearId: id, name: "Hội khỏe", fromDate: WED, toDate: WED })
    .run();
  const data = await getDashboard(selected());
  expect(data).toMatchObject({ holiday: "Hội khỏe", problemLessons: [], duties: [] });
  expect(data.meals.total.meals).toBe(0);
});

it("chưa có học kỳ thì phần học kỳ để trống", async () => {
  expect((await getDashboard(null)).semester).toBeNull();
});

it("đơn nghỉ và ca trực bị bỏ làm tăng đúng số", async () => {
  const teacher = db.select().from(staff).where(eq(staff.code, "GV03")).get()!;
  db.insert(leaves).values({ staffId: teacher.id, fromDate: WED, toDate: WED }).run();
  db.delete(boardingDuties).where(eq(boardingDuties.date, WED)).run();
  const data = await getDashboard(selected());
  expect(data.problemLessons.length).toBeGreaterThan(0);
  expect(data.problemLessons.every((row) => row.absent.staffId === teacher.id)).toBe(true);
  expect(data.duties.every((cell) => cell.people.length === 0)).toBe(true);
  expect(data.semester!.teachersOver.map((item) => item.fullName)).toContain("Lê Minh Đức");
});

/** Cho GV03 nghỉ hôm nay, một ca ghi vắng và một phân công kết thúc sớm mà không có người thay. */
function disturb() {
  const teacher = db.select().from(staff).where(eq(staff.code, "GV03")).get()!;
  db.insert(leaves).values({ staffId: teacher.id, fromDate: WED, toDate: WED }).run();
  const duty = db.select().from(boardingDuties).where(eq(boardingDuties.date, WED)).get()!;
  db.update(boardingDuties).set({ status: "absent" }).where(eq(boardingDuties.id, duty.id)).run();
  const assignment = db.select().from(teachingAssignments).get()!;
  db.update(teachingAssignments)
    .set({ toDate: "2027-03-31" })
    .where(eq(teachingAssignments.id, assignment.id))
    .run();
}

it("số ở từng khối khớp với hàm của trang gốc", async () => {
  disturb();
  const semester = selected();
  const data = await getDashboard(semester);

  const substitution = await getSubstitutionBoard(WED, WED);
  expect(data.problemLessons).toEqual(substitution.rows.filter((row) => row.status !== "covered"));

  const week = await getWeekBoard(WED);
  const onDuty = week.duties.filter((duty) => duty.date === WED && duty.status !== "absent");
  expect(data.duties.flatMap((cell) => cell.people.map((person) => person.id)).sort()).toEqual(
    onDuty.map((duty) => duty.id).sort(),
  );

  expect(data.meals).toEqual(await getMealReport(WED));

  const board = await getAssignmentBoard(semester, WED);
  const summary = data.semester!;
  expect(summary.under).toEqual(board.coverage.filter((item) => item.status === "under"));
  expect(summary.over).toEqual(board.coverage.filter((item) => item.status === "over"));
  for (const [list, status] of [
    [summary.teachersOver, "over"],
    [summary.teachersUnder, "under"],
  ] as const) {
    expect(list.map((item) => item.id).sort()).toEqual(
      board.teachers
        .filter((item) => item.active && item.workload.status === status)
        .map((item) => item.id)
        .sort(),
    );
  }
  expect(summary.upcomingGaps).toEqual(board.changes.filter((item) => item.fromDate > WED));
});

it("phân công kết thúc mà chưa có người thay là một khoảng sẽ lệch", async () => {
  disturb();
  const summary = (await getDashboard(selected())).semester!;
  expect(summary.upcoming).toEqual([]);
  expect(summary.upcomingGaps).toHaveLength(1);
  expect(summary.upcomingGaps[0].fromDate).toBe("2027-04-01");
  expect(summary.upcomingGaps[0].message.match(/từ 01\/04\/2027/g)).toHaveLength(1);
});

it("Chủ nhật không có ca trực hay tiết; ngoài học kỳ thì tính tại ngày cuối học kỳ", async () => {
  process.env.E2E_TODAY = "2027-01-17";
  const sunday = await getDashboard(selected());
  expect(sunday).toMatchObject({ problemLessons: [], duties: [] });
  expect(sunday.meals.total.meals).toBe(0);

  process.env.E2E_TODAY = "2027-07-07";
  const summer = await getDashboard(selected());
  expect(summer).toMatchObject({ hasTimetableToday: false, problemLessons: [] });
  expect(summer.semester!.date).toBe(selected().endDate);
});
