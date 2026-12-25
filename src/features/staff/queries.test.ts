import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { classes, semesters, staff, teachingAssignments } from "@/db/schema";
import { addDays } from "@/domain";
import { createTestDb, type TestDb } from "@/db/test-db";
import { getStaffDetail } from "./queries";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db/client", async (original) => ({
  ...(await original<typeof import("@/db/client")>()),
  getDb: () => state.db,
}));
vi.mock("@/server/authz", () => ({ requireAdmin: async () => ({}) }));

let temp: TestDb;
let db: Db;
beforeEach(() => {
  temp = createTestDb({ seed: true });
  db = temp.db;
  state.db = db;
});
afterEach(() => {
  vi.unstubAllEnvs();
  temp.cleanup();
});

it("khối lượng tiết tính tại hôm nay, tổng học kỳ gồm cả phân công đã kết thúc", async () => {
  // GV03 dạy Toán sáu lớp, mỗi lớp 4 tiết, học kỳ 17 tuần, định mức 20.
  const { id } = db.select().from(staff).where(eq(staff.code, "GV03")).get()!;
  const semester = db.select().from(semesters).where(eq(semesters.number, 2)).get()!;
  const detailOn = async (date: string) => {
    vi.stubEnv("E2E_TODAY", date);
    const detail = await getStaffDetail(id, { ...semester, name: "Học kỳ 2" });
    const { workloadDate, workload } = detail!.semester!;
    const { totalPeriods, semesterPeriods, semesterDifference } = workload;
    return { workloadDate, totalPeriods, semesterPeriods, semesterDifference };
  };
  const whole = { totalPeriods: 24, semesterPeriods: 408, semesterDifference: 68 };
  expect(await detailOn("2027-01-13")).toEqual({ workloadDate: "2027-01-13", ...whole });

  const { id: classId } = db.select().from(classes).where(eq(classes.name, "6A")).get()!;
  db.update(teachingAssignments)
    .set({ toDate: "2027-01-31" })
    .where(and(eq(teachingAssignments.staffId, id), eq(teachingAssignments.classId, classId)))
    .run();
  const [before, after, outside] = [
    await detailOn("2027-01-31"),
    await detailOn("2027-02-01"),
    await detailOn("2027-08-01"),
  ];
  expect(before).toMatchObject({ workloadDate: "2027-01-31", totalPeriods: 24 });
  expect(after).toMatchObject({ workloadDate: "2027-02-01", totalPeriods: 20 });
  // Ngoài học kỳ thì tính tại ngày cuối học kỳ.
  expect(outside).toEqual({ ...after, workloadDate: "2027-05-22" });
  // Vẫn tính phần đã dạy lớp 6A: nhiều hơn năm lớp trọn học kỳ, ít hơn sáu lớp.
  expect(before.semesterPeriods).toBe(after.semesterPeriods);
  expect(after.semesterPeriods).toBeGreaterThan(340);
  expect(after.semesterPeriods).toBeLessThan(408);
});

it("số phân công cần sắp xếp khi ngừng hoạt động chỉ gồm phần chưa kết thúc", async () => {
  const today = "2027-02-22";
  vi.stubEnv("E2E_TODAY", today);
  const { id } = db.select().from(staff).where(eq(staff.code, "GV03")).get()!;
  const [first, second] = db
    .select()
    .from(teachingAssignments)
    .where(eq(teachingAssignments.staffId, id))
    .all();
  const total = async () => (await getStaffDetail(id, null))!.impact.currentAssignments;
  const setDates = (assignmentId: number, dates: { fromDate?: string; toDate?: string }) =>
    db.update(teachingAssignments).set(dates).where(eq(teachingAssignments.id, assignmentId)).run();
  expect(await total()).toBe(6);
  // Hôm nay là ngày cuối thì vẫn còn, kết thúc từ hôm qua thì thôi, chưa bắt đầu thì vẫn tính.
  setDates(first.id, { toDate: today });
  setDates(second.id, { fromDate: addDays(today, 7) });
  expect(await total()).toBe(6);
  setDates(first.id, { toDate: addDays(today, -1) });
  expect(await total()).toBe(5);
});
