import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import {
  boardingDuties,
  leaves,
  periodTimes,
  schoolHolidays,
  schoolYears,
  staff,
  substitutions,
  teachingAssignments,
  timetableSlots,
  timetableVersions,
} from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/test-db";
import { requireStaff } from "@/server/authz";
import { getMySchedule, type ScheduleDay } from "./queries";

const state = vi.hoisted(() => ({ db: null as unknown, staffId: 0 }));
vi.mock("@/db/client", async (original) => ({
  ...(await original<typeof import("@/db/client")>()),
  getDb: () => state.db,
}));
vi.mock("@/server/authz", () => ({
  requireStaff: vi.fn(async () => ({ staffId: state.staffId })),
}));

const [MON, TUE, WED, THU, FRI, SAT] = [11, 12, 13, 14, 15, 16].map((day) => `2027-01-${day}`);

let temp: TestDb;
let db: Db;

const idOf = (code: string) =>
  db.select({ id: staff.id }).from(staff).where(eq(staff.code, code)).get()!.id;

const lessonsOf = (day: ScheduleDay) => day.entries.filter((entry) => entry.kind === "lesson");

/** Tiết sáng thứ Năm của GV03 trong bản TKB mẫu. */
function slot(period: number) {
  return db
    .select()
    .from(timetableSlots)
    .where(
      and(
        eq(timetableSlots.staffId, idOf("GV03")),
        eq(timetableSlots.weekday, 5),
        eq(timetableSlots.session, "S"),
        eq(timetableSlots.period, period),
      ),
    )
    .get()!;
}

function addVersion(status: "draft" | "published", effectiveFrom: string) {
  const { semesterId } = db.select().from(timetableVersions).get()!;
  return db
    .insert(timetableVersions)
    .values({ semesterId, name: status + effectiveFrom, effectiveFrom, status })
    .returning()
    .get().id;
}

beforeEach(() => {
  process.env.E2E_TODAY = WED;
  temp = createTestDb({ seed: true });
  db = temp.db;
  state.db = db;
  state.staffId = idOf("GV03");
});
afterEach(() => {
  delete process.env.E2E_TODAY;
  temp.cleanup();
});

describe("lịch của tôi", () => {
  it("lấy người từ phiên, đủ sáu ngày, tiết theo giờ", async () => {
    const week = await getMySchedule(SAT);
    expect(requireStaff).toHaveBeenCalled();
    expect(week.monday).toBe(MON);
    expect(week.days.map((day) => day.date)).toEqual([MON, TUE, WED, THU, FRI, SAT]);
    const thursday = lessonsOf(week.days[3]);
    expect(thursday.map((item) => [item.session, item.period, item.className])).toEqual([
      ["S", 2, "7A"],
      ["S", 3, "6B"],
      ["S", 4, "6A"],
      ["S", 5, "7B"],
      ["C", 1, "8B"],
      ["C", 2, "8A"],
    ]);
    expect(thursday[0]).toMatchObject({ time: "08:05-08:50", subjectName: "Toán", onLeave: false });
  });

  it("bản công bố giữa tuần đổi lịch từ ngày hiệu lực, bản nháp không hiện", async () => {
    // Bản nháp trống và bản công bố trống: nháp không được ảnh hưởng gì.
    addVersion("draft", TUE);
    const before = await getMySchedule(WED);
    expect(lessonsOf(before.days[3])).toHaveLength(6);

    const next = addVersion("published", THU);
    const first = { ...slot(2), id: undefined };
    db.insert(timetableSlots).values({ ...first, versionId: next, period: 1 }).run();
    const after = await getMySchedule(WED);
    expect(after.days[2]).toEqual(before.days[2]);
    expect(lessonsOf(after.days[3]).map((item) => item.period)).toEqual([1]);
    expect(lessonsOf(after.days[4])).toEqual([]);
  });

  it("đổi giáo viên từ một ngày: trước đó của người cũ, từ đó của người mới", async () => {
    const old = slot(2);
    const source = db
      .select()
      .from(teachingAssignments)
      .where(eq(teachingAssignments.id, old.assignmentId))
      .get()!;
    db.update(teachingAssignments)
      .set({ toDate: WED })
      .where(eq(teachingAssignments.id, source.id))
      .run();
    const copy = { ...source, id: undefined };
    const added = db
      .insert(teachingAssignments)
      .values({ ...copy, staffId: idOf("GV07"), fromDate: THU, toDate: null })
      .returning()
      .get();
    const next = addVersion("published", THU);
    const moved = { ...old, id: undefined };
    db.insert(timetableSlots)
      .values({ ...moved, versionId: next, assignmentId: added.id, staffId: added.staffId })
      .run();

    expect((await getMySchedule(WED)).days[3].entries.filter((e) => e.kind === "lesson")).toEqual([]);
    state.staffId = idOf("GV07");
    expect(lessonsOf((await getMySchedule(WED)).days[3])).toMatchObject([
      { period: 2, className: "7A", subjectName: "Toán" },
    ]);
  });

  it("đang nghỉ thì đánh dấu và nêu người dạy thay, không lộ lý do; người dạy thay thấy tiết", async () => {
    db.insert(leaves)
      .values({ staffId: state.staffId, fromDate: THU, toDate: THU, session: "S", reason: "Bí mật" })
      .run();
    const lesson = slot(2);
    db.insert(substitutions)
      .values({
        date: THU,
        slotId: lesson.id,
        session: "S",
        period: 2,
        absentStaffId: lesson.staffId,
        substituteStaffId: idOf("GV15"),
      })
      .run();

    const mine = await getMySchedule(WED);
    expect(lessonsOf(mine.days[3]).map((item) => [item.onLeave, item.substituteName])).toEqual([
      [true, "Trịnh Đình Hải"],
      [true, null],
      [true, null],
      [true, null],
      [false, null],
      [false, null],
    ]);
    expect(JSON.stringify(mine)).not.toContain("Bí mật");

    state.staffId = idOf("GV15");
    const theirs = await getMySchedule(WED);
    expect(theirs.days[3].entries.filter((entry) => entry.kind === "cover")).toMatchObject([
      { period: 2, className: "7A", absentName: "Lê Minh Đức", time: "08:05-08:50" },
    ]);
    expect(JSON.stringify(theirs)).not.toContain("Bí mật");
  });

  it("ngày nghỉ của trường nêu tên và không có mục nào", async () => {
    const { id } = db.select().from(schoolYears).get()!;
    db.insert(schoolHolidays)
      .values({ schoolYearId: id, name: "Hội khỏe", fromDate: THU, toDate: THU })
      .run();
    const week = await getMySchedule(WED);
    expect(week.days[3]).toEqual({ date: THU, holiday: "Hội khỏe", entries: [] });
  });

  it("ca trực và công trực chỉ của mình", async () => {
    state.staffId = idOf("GV12");
    const mine = eq(boardingDuties.staffId, state.staffId);
    db.update(boardingDuties)
      .set({ status: "done", rateVndSnapshot: 80_000 })
      .where(and(mine, eq(boardingDuties.date, MON)))
      .run();
    process.env.E2E_TODAY = THU;
    const week = await getMySchedule(THU);
    const duties = week.days.flatMap((day) => day.entries.filter((entry) => entry.kind === "duty"));
    expect(duties.map((entry) => entry.status)).toEqual(["done", "planned", "planned"]);
    expect(duties[0]).toMatchObject({
      time: "12:15-13:45",
      locationName: "Phòng ngủ 3 (nam khối 8-9)",
    });
    expect(week.pay).toMatchObject({
      month: "2027-01",
      count: 1,
      amountVnd: 80_000,
      unconfirmed: 1,
    });
  });

  it("tuần ngoài học kỳ thì trống; mở ngày Chủ nhật thì là tuần vừa qua", async () => {
    const summer = await getMySchedule("2027-07-07");
    expect(summer.monday).toBe("2027-07-05");
    expect(summer.days.flatMap((day) => day.entries)).toEqual([]);
    expect(summer.pay).toMatchObject({ month: "2027-07", count: 0, unconfirmed: 0 });

    process.env.E2E_TODAY = "2027-01-17";
    const sunday = await getMySchedule("2027-01-17");
    expect(sunday.monday).toBe(MON);
    expect(sunday.days.map((day) => day.date)).not.toContain(sunday.today);
    expect(lessonsOf(sunday.days[3])).toHaveLength(6);
  });

  it("tiết chưa khai giờ vẫn đứng đúng thứ tự trong buổi", async () => {
    const order = async (code: string) => {
      state.staffId = idOf(code);
      return (await getMySchedule(WED)).days[2].entries.map((entry) =>
        entry.kind === "duty" ? "trực" : `${entry.session}${entry.period}`,
      );
    };
    const dropTime = (session: "S" | "C", period: number) =>
      db
        .delete(periodTimes)
        .where(and(eq(periodTimes.session, session), eq(periodTimes.period, period)))
        .run();
    const homeroom = ["S1", "S2", "S3", "S5", "C1"];
    const duty = ["S1", "S2", "S4", "trực", "C2"];

    dropTime("S", 5);
    expect(await order("GV01")).toEqual(homeroom);
    dropTime("S", 1);
    dropTime("S", 4);
    dropTime("C", 2);
    expect(await order("GV01")).toEqual(homeroom);
    expect(await order("GV12")).toEqual(duty);
    db.delete(periodTimes).run();
    expect(await order("GV01")).toEqual(homeroom);
    expect(await order("GV12")).toEqual(duty);
  });

  it("được phân dạy thay đúng lúc mình nghỉ thì đánh dấu", async () => {
    const lesson = slot(2);
    db.insert(substitutions)
      .values({
        date: THU,
        slotId: lesson.id,
        session: "S",
        period: 2,
        absentStaffId: lesson.staffId,
        substituteStaffId: idOf("GV15"),
      })
      .run();
    state.staffId = idOf("GV15");
    const cover = async () =>
      (await getMySchedule(WED)).days[3].entries.find((entry) => entry.kind === "cover");
    expect(await cover()).toMatchObject({ onLeave: false });
    db.insert(leaves)
      .values({ staffId: state.staffId, fromDate: THU, toDate: THU, session: "S" })
      .run();
    expect(await cover()).toMatchObject({ onLeave: true });
  });
});
