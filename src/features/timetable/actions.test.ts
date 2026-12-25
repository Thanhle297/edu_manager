/** Chạy Server Action trên một file SQLite tạm; chỉ thay phần phiên đăng nhập và bộ nhớ đệm của Next. */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import {
  boardingDuties,
  boardingShifts,
  schoolHolidays,
  semesters,
  substitutions,
  teachingAssignments,
  timetableSlots,
  timetableVersions,
} from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/test-db";
import { cellKey, cellLabel, type TimetableCell } from "@/domain";
import { ForbiddenError, requireAdmin } from "@/server/authz";
import * as actions from "./actions";
import { draftDigest, lessonOf } from "./change";
import { getSheetLoader, getTimetable, listVersions } from "./queries";
import type { SlotChange } from "./schemas";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db/client", async (original) => ({
  ...(await original<typeof import("@/db/client")>()),
  getDb: () => state.db,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/authz", async (original) => ({
  ...(await original<typeof import("@/server/authz")>()),
  requireAdmin: vi.fn(),
}));

let test: TestDb;
let db: Db;
/** Bản đã công bố của dữ liệu mẫu, áp dụng từ 11/01/2027. */
let published: number;
let draft: number;

beforeEach(async () => {
  // Thứ Tư 13/01/2027.
  process.env.E2E_TODAY = "2027-01-13";
  test = createTestDb({ seed: true });
  db = test.db;
  state.db = db;
  published = db.select().from(timetableVersions).get()!.id;
  draft = await duplicate("Nháp", "2027-01-18");
});

afterEach(() => {
  delete process.env.E2E_TODAY;
  vi.mocked(requireAdmin).mockReset();
  test.cleanup();
});

async function duplicate(name: string, effectiveFrom: string, sourceId = published) {
  const result = await actions.duplicateVersion({ sourceId, name, effectiveFrom });
  if (!result.ok) throw new Error(result.message);
  return result.data.id;
}

const slotsOf = (versionId: number) =>
  db.select().from(timetableSlots).where(eq(timetableSlots.versionId, versionId)).all();
const contentOf = (versionId: number) =>
  slotsOf(versionId)
    .map((slot) => `${slot.assignmentId}/${slot.classId}/${slot.staffId}@${cellKey(slot)}`)
    .sort();
const versionRow = (id: number) =>
  db.select().from(timetableVersions).where(eq(timetableVersions.id, id)).get();
const change = (input: SlotChange, versionId = draft) =>
  actions.changeTimetable({ versionId, change: input });

async function digest(id: number) {
  const sheet = (await getTimetable(id))!;
  return draftDigest(sheet.version, sheet.slots);
}

async function ask(id: number) {
  const result = await actions.publishVersion({ id, expected: await digest(id), confirmed: null });
  if (result.ok) throw new Error("đáng lẽ phải hỏi lại");
  return result.fieldErrors?.confirm ?? `TỪ CHỐI: ${result.message}`;
}

async function publish(id: number) {
  const confirmed = await ask(id);
  const result = await actions.publishVersion({ id, expected: await digest(id), confirmed });
  if (!result.ok) throw new Error(result.message);
  return result.data.id;
}

const SATURDAY: TimetableCell = { weekday: 7, session: "S", period: 1 };

/** Hai tiết khác phân công, cùng lớp, đổi chỗ được cho nhau. */
function swappable(versionId: number) {
  const slots = slotsOf(versionId);
  const busy = (staffId: number, cell: TimetableCell, ignore: number[]) =>
    slots.some(
      (slot) =>
        slot.staffId === staffId && cellKey(slot) === cellKey(cell) && !ignore.includes(slot.id),
    );
  for (const first of slots) {
    for (const second of slots) {
      if (first.classId !== second.classId || first.staffId === second.staffId) continue;
      const ignore = [first.id, second.id];
      if (!busy(first.staffId, second, ignore) && !busy(second.staffId, first, ignore)) {
        return [lessonOf(first), lessonOf(second)] as const;
      }
    }
  }
  throw new Error("không có cặp nào");
}

describe("nhân bản và xếp tiết", () => {
  it("bản sao có đủ tiết và là bản nháp", () => {
    expect(contentOf(draft)).toEqual(contentOf(published));
    expect(versionRow(draft)).toMatchObject({ status: "draft", effectiveFrom: "2027-01-18" });
  });

  it("gỡ, xếp, chuyển, đổi chỗ chỉ đụng tới đúng tiết đó", async () => {
    const before = contentOf(draft);
    const lesson = lessonOf(slotsOf(draft)[0]);
    const moved = { ...lesson, cell: SATURDAY };
    expect(await change({ kind: "move", lesson, to: SATURDAY })).toMatchObject({ ok: true });
    expect(contentOf(draft)).not.toEqual(before);
    expect(await change({ kind: "remove", lesson: moved })).toMatchObject({ ok: true });
    expect(slotsOf(draft)).toHaveLength(before.length - 1);
    expect(await change({ kind: "place", lesson })).toMatchObject({ ok: true });
    expect(contentOf(draft)).toEqual(before);

    const [first, second] = swappable(draft);
    expect(await change({ kind: "swap", first, second })).toMatchObject({ ok: true });
    const after = contentOf(draft);
    expect(after).toHaveLength(before.length);
    expect(after.filter((line) => !before.includes(line))).toHaveLength(2);
    expect(
      await change({
        kind: "swap",
        first: { ...first, cell: second.cell },
        second: { ...second, cell: first.cell },
      }),
    ).toMatchObject({ ok: true });
    expect(contentOf(draft)).toEqual(before);
  });

  it("đổi chỗ hỏng giữa chừng thì không mất tiết nào", async () => {
    const before = contentOf(draft);
    const [first, second] = swappable(draft);
    // Câu cập nhật thứ hai luôn lỗi.
    db.$client.exec(`CREATE TEMP TABLE hits (n); CREATE TEMP TRIGGER boom
      BEFORE UPDATE ON main.timetable_slots BEGIN
        INSERT INTO hits VALUES (1);
        SELECT RAISE(ABORT, 'hỏng') WHERE (SELECT count(*) FROM hits) > 1;
      END`);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await change({ kind: "swap", first, second })).toMatchObject({ ok: false });
    expect(contentOf(draft)).toEqual(before);
    vi.restoreAllMocks();
  });

  it("từ chối khi GV hoặc lớp đã có tiết, và khi đã xếp đủ", async () => {
    const slots = slotsOf(draft);
    const lesson = lessonOf(slots[0]);
    expect(await change({ kind: "place", lesson: { ...lesson, cell: SATURDAY } })).toMatchObject({
      ok: false,
      message: expect.stringContaining("Đã xếp đủ"),
    });

    // Gỡ một tiết rồi thử đưa vào giờ GV đó đang dạy lớp khác, ở ô lớp mình trống.
    const free = (classId: number, cell: TimetableCell) =>
      !slots.some((slot) => slot.classId === classId && cellKey(slot) === cellKey(cell));
    const [mine, other] = slots
      .flatMap((a) => slots.map((b) => [a, b] as const))
      .find(([a, b]) => a.staffId === b.staffId && a.classId !== b.classId && free(a.classId, b))!;
    await change({ kind: "remove", lesson: lessonOf(mine) });
    const target = lessonOf(other).cell;
    expect(
      await change({ kind: "place", lesson: { assignmentId: mine.assignmentId, cell: target } }),
    ).toMatchObject({ ok: false, message: expect.stringContaining("đang dạy lớp") });
    expect(slotsOf(draft)).toHaveLength(slots.length - 1);
  });

  it("trạng thái đang thấy đã cũ thì từ chối", async () => {
    const [first, second] = swappable(draft);
    await change({ kind: "move", lesson: first, to: SATURDAY });
    const stale: SlotChange[] = [
      { kind: "remove", lesson: first },
      { kind: "move", lesson: first, to: { ...SATURDAY, period: 2 } },
      { kind: "swap", first, second },
      { kind: "move", lesson: second, to: SATURDAY },
      { kind: "place", lesson: { ...second, cell: SATURDAY } },
    ];
    const before = contentOf(draft);
    for (const input of stale) {
      expect(await change(input)).toMatchObject({
        ok: false,
        message: expect.stringContaining("vừa được người khác thay đổi"),
      });
    }
    expect(contentOf(draft)).toEqual(before);
  });

  it("từ chối phân công của học kỳ khác, tiết ngoài khung giờ, đổi chỗ vô nghĩa", async () => {
    const { id, ...row } = db.select().from(teachingAssignments).get()!;
    const other = db
      .insert(teachingAssignments)
      .values({ ...row, semesterId: db.select().from(semesters).where(eq(semesters.number, 1)).get()!.id })
      .returning()
      .get();
    expect(
      await change({ kind: "place", lesson: { assignmentId: other.id, cell: SATURDAY } }),
    ).toMatchObject({ ok: false, message: "Không tìm thấy phân công này" });

    const own = slotsOf(draft).filter((slot) => slot.assignmentId === id);
    expect(
      await change({ kind: "move", lesson: lessonOf(own[0]), to: { ...SATURDAY, period: 9 } }),
    ).toMatchObject({ ok: false, message: expect.stringContaining("khung giờ") });
    expect(
      await change({ kind: "swap", first: lessonOf(own[0]), second: lessonOf(own[1]) }),
    ).toMatchObject({ ok: false, message: expect.stringContaining("không cần đổi chỗ") });
  });
});

describe("bản đã công bố", () => {
  it("mọi thao tác ghi đều bị từ chối", async () => {
    const before = contentOf(published);
    const row = versionRow(published)!;
    const [first, second] = swappable(published);
    const { name, effectiveFrom } = row;
    const results = [
      await change({ kind: "remove", lesson: first }, published),
      await change({ kind: "place", lesson: { ...first, cell: SATURDAY } }, published),
      await change({ kind: "move", lesson: first, to: SATURDAY }, published),
      await change({ kind: "swap", first, second }, published),
      await actions.updateVersion({
        id: published,
        name: "Đổi",
        effectiveFrom: "2027-02-01",
        expected: { name, effectiveFrom },
      }),
      await actions.deleteVersion({ id: published, expected: await digest(published) }),
      await actions.publishVersion({
        id: published,
        expected: await digest(published),
        confirmed: null,
      }),
    ];
    for (const result of results) {
      expect(result).toEqual({
        ok: false,
        message: "Bản đã công bố chỉ xem được. Hãy nhân bản để sửa.",
      });
    }
    expect(contentOf(published)).toEqual(before);
    expect(versionRow(published)).toEqual(row);
  });

  it("chỉ thu hồi được khi chưa tới ngày hiệu lực và chưa có dạy thay", async () => {
    expect(await actions.withdrawVersion({ id: published })).toMatchObject({
      ok: false,
      message: expect.stringContaining("đã đến ngày hiệu lực"),
    });
    const id = await publish(draft);
    const slot = slotsOf(id).find((item) => item.weekday === 2)!;
    const substitute = slotsOf(id).find((item) => item.staffId !== slot.staffId)!.staffId;
    const { id: subId } = db
      .insert(substitutions)
      .values({
        date: "2027-01-18",
        slotId: slot.id,
        session: slot.session,
        period: slot.period,
        absentStaffId: slot.staffId,
        substituteStaffId: substitute,
      })
      .returning()
      .get();
    expect(await actions.withdrawVersion({ id })).toMatchObject({
      ok: false,
      message: expect.stringContaining("đã có lượt dạy thay"),
    });
    db.delete(substitutions).where(eq(substitutions.id, subId)).run();
    expect(await actions.withdrawVersion({ id })).toMatchObject({ ok: true });
    expect(versionRow(id)?.status).toBe("draft");
  });
});

describe("sửa và xóa bản nháp", () => {
  it("ngày hiệu lực ngoài học kỳ bị từ chối", async () => {
    const expected = { name: "Nháp", effectiveFrom: "2027-01-18" };
    for (const effectiveFrom of ["2027-01-10", "2027-05-23"]) {
      expect(
        await actions.updateVersion({ id: draft, name: "Nháp", effectiveFrom, expected }),
      ).toMatchObject({ ok: false, fieldErrors: { effectiveFrom: expect.any(String) } });
    }
    // Học kỳ có thể bị sửa sau khi tạo bản nháp nên lúc công bố phải xét lại.
    db.update(timetableVersions)
      .set({ effectiveFrom: "2027-06-01" })
      .where(eq(timetableVersions.id, draft))
      .run();
    expect(await ask(draft)).toContain("phải nằm trong học kỳ");
  });

  it("trang cũ không ghi đè, không xóa bản người khác vừa sửa", async () => {
    const expected = await digest(draft);
    const seen = { name: "Nháp", effectiveFrom: "2027-01-18" };
    const rename = (name: string) =>
      actions.updateVersion({ id: draft, name, effectiveFrom: seen.effectiveFrom, expected: seen });
    expect(await rename("Nháp A")).toMatchObject({ ok: true });
    expect(await rename("Nháp B")).toMatchObject({ ok: false });
    for (const action of [actions.deleteVersion, actions.publishVersion]) {
      expect(await action({ id: draft, expected, confirmed: null })).toMatchObject({
        ok: false,
        message: expect.stringContaining("vừa được người khác thay đổi"),
      });
    }
    expect(await actions.deleteVersion({ id: draft, expected: await digest(draft) })).toMatchObject({
      ok: true,
    });
    expect(versionRow(draft)).toBeUndefined();
    expect(slotsOf(draft)).toHaveLength(0);
  });
});

describe("công bố", () => {
  it("chưa đồng ý hoặc đồng ý với câu hỏi cũ thì không ghi gì", async () => {
    const question = await ask(draft);
    expect(question).not.toContain("chưa xếp");
    expect(versionRow(draft)?.status).toBe("draft");
    await change({ kind: "remove", lesson: lessonOf(slotsOf(draft)[0]) });
    const result = await actions.publishVersion({
      id: draft,
      expected: await digest(draft),
      confirmed: question,
    });
    expect(result).toMatchObject({
      ok: false,
      fieldErrors: { confirm: expect.stringContaining("còn 1 tiết chưa xếp") },
    });
    expect(versionRow(draft)?.status).toBe("draft");
  });

  it("có lỗi thì liệt kê và không cho công bố", async () => {
    const { assignmentId } = slotsOf(draft).find((slot, _, all) =>
      all.some((other) => other !== slot && other.assignmentId === slot.assignmentId),
    )!;
    db.update(teachingAssignments)
      .set({ periodsPerWeek: 1 })
      .where(eq(teachingAssignments.id, assignmentId))
      .run();
    const answer = await ask(draft);
    expect(answer).toMatch(/^TỪ CHỐI/);
    expect(answer).toContain("xếp dư");
    expect(versionRow(draft)?.status).toBe("draft");
  });

  it("còn tiết của phân công hết hiệu lực thì không công bố được, gỡ ra thì được", async () => {
    const { assignmentId } = slotsOf(draft)[0];
    const lessons = slotsOf(draft)
      .filter((slot) => slot.assignmentId === assignmentId)
      .map(lessonOf);
    const missing = async () =>
      (await listVersions(versionRow(draft)!.semesterId)).find((row) => row.id === draft)?.missing;
    const setDates = (toDate: string | null) =>
      db
        .update(teachingAssignments)
        .set({ toDate })
        .where(eq(teachingAssignments.id, assignmentId))
        .run();

    // Bản đang công bố áp dụng từ 11/01 nên phân công này kết thúc giữa chừng; bản nháp thì từ 18/01.
    setDates("2027-01-17");
    const answer = await ask(draft);
    expect(answer).toMatch(/^TỪ CHỐI/);
    expect(answer).toContain("phân công đã kết thúc ngày 17/01/2027, trước ngày áp dụng 18/01/2027");
    for (const { cell } of lessons) expect(answer).toContain(cellLabel(cell));
    expect(answer).toContain("Hãy gỡ các tiết này");
    expect(versionRow(draft)?.status).toBe("draft");

    for (const lesson of lessons) {
      expect(await change({ kind: "remove", lesson })).toMatchObject({ ok: true });
    }
    // Không còn tiết nên phân công rời khỏi bản; xếp lại (kể cả do hoàn tác) vẫn nêu đúng lý do.
    expect((await getTimetable(draft))!.assignments.some((item) => item.id === assignmentId)).toBe(false);
    expect(await change({ kind: "place", lesson: lessons[0] })).toMatchObject({
      ok: false,
      message: expect.stringContaining("phân công đã kết thúc ngày 17/01/2027"),
    });
    expect(await missing()).toBe(0);
    expect(await ask(draft)).not.toContain("chưa xếp");

    // Có hiệu lực trở lại nhưng kết thúc giữa chừng: tính là chưa xếp cho tới khi xếp đủ, rồi cảnh báo riêng.
    setDates("2027-02-28");
    expect(await missing()).toBe(lessons.length);
    for (const lesson of lessons) {
      expect(await change({ kind: "place", lesson })).toMatchObject({ ok: true });
    }
    const question = await ask(draft);
    expect(question).toContain("1 phân công kết thúc giữa thời gian áp dụng");
    expect(question).toContain("cần bản mới từ ngày 01/03/2027");
    expect(question).not.toContain("chưa xếp");
    await publish(draft);
  });

  it("trùng ngày hiệu lực: bản mới luôn thay bản cũ, kể cả khi tạo trước", async () => {
    const later = await duplicate("Tạo sau", "2027-01-18");
    expect(await publish(later)).toBe(later);
    const before = contentOf(draft);
    expect(await ask(draft)).toContain('Đã có "Tạo sau" áp dụng cùng ngày. Bản mới sẽ thay thế.');
    const id = await publish(draft);
    expect(id).toBeGreaterThan(later);
    expect(contentOf(id)).toEqual(before);
    expect(versionRow(draft)).toBeUndefined();

    process.env.E2E_TODAY = "2027-01-20";
    const semesterId = versionRow(id)!.semesterId;
    const rows = await listVersions(semesterId);
    expect(rows.find((row) => row.active)?.name).toBe("Nháp");
    expect(rows.filter((row) => row.replaced).map((row) => row.name)).toEqual(["Tạo sau"]);
  });

  /** Ghi một lượt dạy thay cho tiết đầu tiên khớp điều kiện của bản đang áp dụng. */
  function substitute(date: string, weekday: number, skipStaff: number[] = []) {
    const slots = slotsOf(published);
    const slot = slots.find(
      (item) => item.weekday === weekday && !skipStaff.includes(item.staffId),
    )!;
    const busy = new Set(
      slots.filter((item) => cellKey(item) === cellKey(slot)).map((item) => item.staffId),
    );
    const helper = slots.find((item) => !busy.has(item.staffId))!.staffId;
    const row = db
      .insert(substitutions)
      .values({
        date,
        slotId: slot.id,
        session: slot.session,
        period: slot.period,
        absentStaffId: slot.staffId,
        substituteStaffId: helper,
      })
      .returning()
      .get();
    return { slot, row, helper };
  }
  const subRow = (id: number) =>
    db.select().from(substitutions).where(eq(substitutions.id, id)).get();

  it("chuyển lượt dạy thay còn tiết tương ứng, nêu rồi xóa lượt không còn, bỏ qua ngày trước đó", async () => {
    const past = substitute("2027-01-12", 3);
    const kept = substitute("2027-01-18", 2);
    const lost = substitute("2027-01-20", 4);
    // Bản mới bỏ tiết của lượt thứ Tư.
    await change({ kind: "remove", lesson: lessonOf(lost.slot) });

    const question = await ask(draft);
    expect(question).toContain("1 lượt dạy thay không còn tiết tương ứng");
    expect(question).toContain("- 20/01/2027, tiết");
    expect(question).toContain("1 lượt dạy thay được giữ");
    expect(question).not.toContain("18/01/2027, tiết");
    expect(subRow(kept.row.id)?.slotId).toBe(kept.slot.id);
    expect(subRow(lost.row.id)).toBeDefined();

    const id = await publish(draft);
    const target = slotsOf(id).find(
      (slot) => slot.classId === kept.slot.classId && cellKey(slot) === cellKey(kept.slot),
    )!;
    expect(subRow(kept.row.id)?.slotId).toBe(target.id);
    expect(subRow(lost.row.id)).toBeUndefined();
    expect(subRow(past.row.id)?.slotId).toBe(past.slot.id);
  });

  it("chỉ xét các ngày bản mới áp dụng, không lấn sang bản công bố sau đó", async () => {
    const later = await duplicate("Từ 25/01", "2027-01-25");
    await publish(later);
    const slot = slotsOf(later).find((item) => item.weekday === 2)!;
    const helper = slotsOf(later).find((item) => item.staffId !== slot.staffId)!.staffId;
    const row = db
      .insert(substitutions)
      .values({
        date: "2027-01-25",
        slotId: slot.id,
        session: slot.session,
        period: slot.period,
        absentStaffId: slot.staffId,
        substituteStaffId: helper,
      })
      .returning()
      .get();
    expect(await ask(draft)).not.toContain("lượt dạy thay được giữ");
    await publish(draft);
    expect(subRow(row.id)?.slotId).toBe(slot.id);
  });

  it("báo ca trực sắp tới bị trùng giờ và người dạy thay bị trùng tiết mới", async () => {
    // Ca ăn 11:15 trùng tiết 5 sáng: tìm GV không có tiết 5 thứ Hai, có tiết khác, rồi chuyển vào đó.
    const shift = db.select().from(boardingShifts).where(eq(boardingShifts.kind, "an")).get()!;
    const duty = db.select().from(boardingDuties).where(eq(boardingDuties.shiftId, shift.id)).get()!;
    const slots = slotsOf(draft);
    const fifth = { weekday: 2, session: "S" as const, period: 5 };
    const occupied = slots.filter((slot) => cellKey(slot) === cellKey(fifth));
    const busy = new Set(occupied.map((slot) => slot.staffId));
    const mover = slots.find((slot) => {
      if (busy.has(slot.staffId)) return false;
      const holder = occupied.find((item) => item.classId === slot.classId);
      return holder !== undefined;
    })!;
    const holder = occupied.find((item) => item.classId === mover.classId)!;
    await change({ kind: "remove", lesson: lessonOf(holder) });
    expect(await change({ kind: "move", lesson: lessonOf(mover), to: fifth })).toMatchObject({
      ok: true,
    });
    db.insert(boardingDuties)
      .values({
        date: "2027-01-18",
        shiftId: shift.id,
        locationId: duty.locationId,
        staffId: mover.staffId,
      })
      .run();
    // Người này cũng được phân dạy thay đúng giờ đó cho một lớp khác.
    const covered = occupied.find((slot) => slot.classId !== mover.classId)!;
    const original = slotsOf(published).find(
      (slot) => slot.classId === covered.classId && cellKey(slot) === cellKey(fifth),
    )!;
    db.insert(substitutions)
      .values({
        date: "2027-01-18",
        slotId: original.id,
        session: "S",
        period: 5,
        absentStaffId: original.staffId,
        substituteStaffId: mover.staffId,
      })
      .run();

    const question = await ask(draft);
    expect(question).toContain("ca trực bán trú bị trùng giờ dạy");
    expect(question).toContain("- 18/01/2027:");
    expect(question).toContain("Người dạy thay bị trùng tiết của chính mình");

    // Hôm đó trường nghỉ thì không ai dạy hay trực: lượt dạy thay vẫn được chuyển, không báo trùng.
    const { schoolYearId } = db.select().from(semesters).get()!;
    const day = { fromDate: "2027-01-18", toDate: "2027-01-18" };
    db.insert(schoolHolidays).values({ schoolYearId, name: "Hội thao", ...day }).run();
    const onHoliday = await ask(draft);
    expect(onHoliday).toContain("1 lượt dạy thay được giữ");
    expect(onHoliday).not.toContain("ca trực bán trú bị trùng giờ dạy");
    expect(onHoliday).not.toContain("Người dạy thay bị trùng tiết");
    await publish(draft);
    expect(
      db
        .select()
        .from(boardingDuties)
        .where(and(eq(boardingDuties.date, "2027-01-18"), eq(boardingDuties.staffId, mover.staffId)))
        .all(),
    ).toHaveLength(1);
  });
});

describe("quyền", () => {
  it("GV bị từ chối ở mọi action và query", async () => {
    vi.mocked(requireAdmin).mockRejectedValue(new ForbiddenError("Cấm."));
    for (const action of Object.values(actions)) {
      expect(await action({})).toEqual({ ok: false, message: "Cấm." });
    }
    for (const query of [getSheetLoader, () => getTimetable(1), () => listVersions(1)]) {
      await expect(query()).rejects.toThrow("Cấm.");
    }
  });
});
