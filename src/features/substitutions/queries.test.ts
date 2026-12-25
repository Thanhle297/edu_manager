import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import {
  leaves,
  schoolHolidays,
  schoolYears,
  staff,
  substitutions,
  timetableSlots,
} from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/test-db";
import {
  getMonthlySummary,
  getSubstitutionBoard,
  listLeaves,
  listMySubstitutions,
} from "./queries";

const state = vi.hoisted(() => ({ db: null as unknown, staffId: 0 }));
vi.mock("@/db/client", async (original) => ({
  ...(await original<typeof import("@/db/client")>()),
  getDb: () => state.db,
}));
vi.mock("@/server/authz", () => ({
  requireAdmin: async () => ({}),
  requireStaff: async () => ({ staffId: state.staffId }),
}));

let temp: TestDb;
let db: Db;
const THURSDAY = "2027-01-14";

const idOf = (code: string) =>
  db.select({ id: staff.id }).from(staff).where(eq(staff.code, code)).get()!.id;

function substitute(absent: string, period: number, session: "S" | "C", by: string) {
  const slot = db
    .select()
    .from(timetableSlots)
    .where(
      and(
        eq(timetableSlots.staffId, idOf(absent)),
        eq(timetableSlots.weekday, 5),
        eq(timetableSlots.session, session),
        eq(timetableSlots.period, period),
      ),
    )
    .get()!;
  db.insert(substitutions)
    .values({
      date: THURSDAY,
      slotId: slot.id,
      session,
      period,
      absentStaffId: slot.staffId,
      substituteStaffId: idOf(by),
      note: "Ôn tập",
    })
    .run();
}

beforeAll(() => {
  temp = createTestDb({ seed: true });
  db = temp.db;
  state.db = db;
  db.insert(leaves)
    .values({ staffId: idOf("GV03"), fromDate: THURSDAY, toDate: THURSDAY, reason: "Bí mật" })
    .run();
  // GV03 thứ Năm: sáng 2 (7A), 3, 4, 5; chiều 1 (8B), 2.
  substitute("GV03", 1, "C", "GV04");
  substitute("GV03", 2, "S", "GV04");
  substitute("GV03", 3, "S", "GV15");
});
afterAll(() => temp.cleanup());

it("bảng dạy thay của BGH đủ tiết và không mang theo lý do nghỉ", async () => {
  const board = await getSubstitutionBoard(THURSDAY, THURSDAY);
  expect(board.rows.map((row) => [row.session, row.period, row.status])).toEqual([
    ["S", 2, "covered"],
    ["S", 3, "covered"],
    ["S", 4, "uncovered"],
    ["S", 5, "uncovered"],
    ["C", 1, "covered"],
    ["C", 2, "uncovered"],
  ]);
  expect(JSON.stringify(board)).not.toContain("Bí mật");
});

it("tổng hợp tháng tính theo ngày hiện tại; xóa đơn thì nêu ngày có lượt không còn đơn nghỉ", async () => {
  vi.stubEnv("E2E_TODAY", "2027-01-13");
  expect((await getMonthlySummary("2027-01")).total).toEqual({
    taught: 0,
    upcoming: 3,
    review: 0,
    assigned: 3,
    missed: 6,
    uncovered: 3,
  });
  vi.stubEnv("E2E_TODAY", "2027-01-15");
  const after = await getMonthlySummary("2027-01");
  expect(after.total).toMatchObject({ taught: 3, upcoming: 0, assigned: 3, missed: 6 });
  expect(after.withoutLeave).toEqual([]);

  const removed = db.delete(leaves).returning().all();
  const { total, withoutLeave, today } = await getMonthlySummary("2027-01");
  expect(total).toMatchObject({ taught: 3, review: 0, assigned: 3, missed: 0, uncovered: 0 });
  expect(withoutLeave).toEqual([{ date: THURSDAY, count: 3 }]);
  expect(today).toBe("2027-01-15");
  db.insert(leaves).values(removed).run();
  vi.unstubAllEnvs();
});

it("ngày trường nghỉ: lượt đã ghi không bị xóa, không hiện và không tính; bỏ ngày nghỉ thì như cũ", async () => {
  state.staffId = idOf("GV04");
  const everything = async () => ({
    board: await getSubstitutionBoard("2027-01-11", "2027-01-16"),
    summary: await getMonthlySummary("2027-01"),
    leaves: await listLeaves({ from: THURSDAY, to: THURSDAY, staffId: null }),
    mine: await listMySubstitutions("2027-01-11", "2027-01-16"),
  });
  const before = await everything();
  expect(before.board).toMatchObject({ holidays: [] });
  expect(before.board.rows).toHaveLength(6);
  const records = db.select().from(substitutions).all();
  expect(records).toHaveLength(3);

  const holiday = db
    .insert(schoolHolidays)
    .values({
      schoolYearId: db.select().from(schoolYears).get()!.id,
      name: "Hội thao",
      fromDate: THURSDAY,
      toDate: "2027-01-15",
    })
    .returning()
    .get();
  const expectNothing = ({ board, summary, mine }: Awaited<ReturnType<typeof everything>>) => {
    expect(board.rows).toEqual([]);
    expect(board.duties).toEqual([]);
    expect(board.holidays).toEqual([
      { date: THURSDAY, name: "Hội thao" },
      { date: "2027-01-15", name: "Hội thao" },
    ]);
    expect(summary.staff).toEqual([]);
    expect(summary.withoutLeave).toEqual([]);
    expect(mine).toEqual([]);
  };
  const during = await everything();
  expectNothing(during);
  expect(during.leaves).toMatchObject([{ lessons: 0, uncovered: 0, duties: 0 }]);
  // Lượt không còn đơn nghỉ vốn phải báo "cần xem lại", ngày nghỉ thì không.
  const removed = db.delete(leaves).returning().all();
  expectNothing(await everything());
  db.insert(leaves).values(removed).run();
  expect(db.select().from(substitutions).all()).toEqual(records);

  db.delete(schoolHolidays).where(eq(schoolHolidays.id, holiday.id)).run();
  expect(await everything()).toEqual(before);
});

it("GV chỉ thấy lịch dạy thay của mình, sáng trước chiều, trong đúng khoảng ngày", async () => {
  state.staffId = idOf("GV04");
  const mine = await listMySubstitutions("2027-01-11", "2027-01-16");
  expect(mine).toMatchObject([
    {
      date: THURSDAY,
      session: "S",
      period: 2,
      time: "08:05-08:50",
      className: "7A",
      subjectName: "Toán",
      absentName: "Lê Minh Đức",
      note: "Ôn tập",
    },
    { session: "C", period: 1, className: "8B" },
  ]);
  expect(mine).toHaveLength(2);
  expect(await listMySubstitutions("2027-01-15", "2027-01-31")).toEqual([]);
  state.staffId = idOf("GV01");
  expect(await listMySubstitutions("2027-01-11", "2027-01-16")).toEqual([]);
});
