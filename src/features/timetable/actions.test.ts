/** Chạy Server Action trên một file SQLite tạm; chỉ thay phần phiên đăng nhập và bộ nhớ đệm của Next. */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import {
  boardingDuties,
  boardingShifts,
  leaves,
  periodTimes,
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
import * as publishing from "./publish-actions";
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
  delete process.env.E2E_NOW;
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
  const result = await publishing.publishVersion({ id, expected: await digest(id), confirmed: null });
  if (result.ok) throw new Error("đáng lẽ phải hỏi lại");
  return result.fieldErrors?.confirm ?? `TỪ CHỐI: ${result.message}`;
}

async function publish(id: number) {
  const confirmed = await ask(id);
  const result = await publishing.publishVersion({ id, expected: await digest(id), confirmed });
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
      await publishing.publishVersion({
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
    expect(await publishing.withdrawVersion({ id: published })).toMatchObject({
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
    expect(await publishing.withdrawVersion({ id })).toMatchObject({
      ok: false,
      message: expect.stringContaining("đã có lượt dạy thay"),
    });
    db.delete(substitutions).where(eq(substitutions.id, subId)).run();
    expect(await publishing.withdrawVersion({ id })).toMatchObject({ ok: true });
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
    for (const action of [actions.deleteVersion, publishing.publishVersion]) {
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
  it("nhiều tiết chưa xếp: dòng cuối danh sách đổi mà số dòng giữ nguyên thì phải hỏi lại", async () => {
    const { semesterId } = versionRow(draft)!;
    const created = await actions.createVersion({
      semesterId,
      name: "Trống",
      effectiveFrom: "2027-01-18",
    });
    const id = created.ok ? created.data.id : 0;
    const before = await ask(id);
    const lines = before.split("\n").filter((line) => line.includes("chưa xếp ("));
    expect(lines.length).toBeGreaterThan(50);

    // Phân công nằm cuối danh sách được giao thêm tiết.
    const last = (await getTimetable(id))!.assignments.at(-1)!;
    db.update(teachingAssignments)
      .set({ periodsPerWeek: last.periodsPerWeek + 1 })
      .where(eq(teachingAssignments.id, last.id))
      .run();
    const result = await publishing.publishVersion({
      id,
      expected: await digest(id),
      confirmed: before,
    });
    if (result.ok) throw new Error("đáng lẽ phải hỏi lại");
    const after = result.fieldErrors!.confirm.split("\n");
    expect(after).toHaveLength(before.split("\n").length);
    expect(after.at(-1)).not.toBe(lines.at(-1));
    expect(versionRow(id)?.status).toBe("draft");
  });

  it("chưa đồng ý hoặc đồng ý với câu hỏi cũ thì không ghi gì", async () => {
    const question = await ask(draft);
    expect(question).not.toContain("chưa xếp");
    expect(versionRow(draft)?.status).toBe("draft");
    await change({ kind: "remove", lesson: lessonOf(slotsOf(draft)[0]) });
    const result = await publishing.publishVersion({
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

  /** Ghi thẳng ngày hiệu lực của bản nháp, như khi người dùng sửa ngày. */
  const moveDraft = (effectiveFrom: string, id = draft) =>
    db.update(timetableVersions).set({ effectiveFrom }).where(eq(timetableVersions.id, id)).run();
  const SUGGESTED = /Ngày hiệu lực sớm nhất dùng được là (\d{2})\/(\d{2})\/(\d{4})/;
  const suggestedDate = (answer: string) => {
    const [, day, month, year] = SUGGESTED.exec(answer)!;
    return `${year}-${month}-${day}`;
  };

  describe("lượt dạy thay đã diễn ra", () => {
    it("không còn tiết tương ứng thì từ chối, nêu lượt đó và ngày sớm nhất công bố được", async () => {
      // Hôm nay là thứ Tư 13/01. Bản mới bỏ tiết của lượt thứ Ba và lượt thứ Năm, giữ tiết của lượt thứ Hai.
      const kept = substitute("2027-01-11", 2);
      const taught = substitute("2027-01-12", 3);
      const upcoming = substitute("2027-01-14", 5);
      moveDraft("2027-01-11");
      for (const { slot } of [taught, upcoming]) {
        await change({ kind: "remove", lesson: lessonOf(slot) });
      }
      const answer = await ask(draft);
      expect(answer).toMatch(/^TỪ CHỐI: 1 lượt dạy thay đã diễn ra không còn tiết tương ứng/);
      expect(answer).toContain("- 12/01/2027, tiết");
      expect(answer).not.toContain("- 14/01/2027");
      expect(suggestedDate(answer)).toBe("2027-01-13");
      expect(versionRow(draft)?.status).toBe("draft");
      expect(subRow(taught.row.id)?.slotId).toBe(taught.slot.id);

      // Xếp lại tiết đó thì lượt đã diễn ra được chuyển sang bản mới như thường.
      await change({ kind: "place", lesson: lessonOf(taught.slot) });
      const question = await ask(draft);
      expect(question).toContain("2 lượt dạy thay được giữ");
      expect(question).toContain("1 lượt dạy thay không còn tiết tương ứng trong bản mới nên SẼ BỊ XÓA");
      await change({ kind: "remove", lesson: lessonOf(taught.slot) });

      // Dùng đúng ngày gợi ý thì công bố được, lượt cũ không bị đụng tới.
      moveDraft("2027-01-13");
      expect(await ask(draft)).toContain("SẼ BỊ XÓA:\n- 14/01/2027");
      await publish(draft);
      expect(subRow(kept.row.id)?.slotId).toBe(kept.slot.id);
      expect(subRow(taught.row.id)?.slotId).toBe(taught.slot.id);
      expect(subRow(upcoming.row.id)).toBeUndefined();
    });

    it("ngày gợi ý không rơi vào chỗ bản này lại thay một bản khác có lượt đã diễn ra", async () => {
      // Bản khác áp dụng từ 14/01 có lượt dạy thay ngày 15/01 mà bản nháp cũng không còn tiết đó.
      const early = substitute("2027-01-12", 3);
      const other = await duplicate("Từ 14/01", "2027-01-14");
      await publish(other);
      const slot = slotsOf(other).find((item) => item.weekday === 6)!;
      const busy = new Set(
        slotsOf(other).filter((item) => cellKey(item) === cellKey(slot)).map((item) => item.staffId),
      );
      db.insert(substitutions)
        .values({
          date: "2027-01-15",
          slotId: slot.id,
          session: slot.session,
          period: slot.period,
          absentStaffId: slot.staffId,
          substituteStaffId: slotsOf(other).find((item) => !busy.has(item.staffId))!.staffId,
        })
        .run();
      process.env.E2E_TODAY = "2027-01-20";
      await change({ kind: "remove", lesson: lessonOf(early.slot) });
      await change({ kind: "remove", lesson: lessonOf(slot) });

      // 13/01: bản nháp chỉ áp dụng đúng một ngày, trước bản kia.
      moveDraft("2027-01-12");
      expect(suggestedDate(await ask(draft))).toBe("2027-01-13");
      moveDraft("2027-01-13");
      expect(await ask(draft)).not.toMatch(/^TỪ CHỐI/);

      // Thêm lượt đã diễn ra ngày 13/01 thì 14/01 và 15/01 đều vướng lượt của bản kia.
      const wednesday = substitute("2027-01-13", 4);
      await change({ kind: "remove", lesson: lessonOf(wednesday.slot) });
      moveDraft("2027-01-12");
      const answer = await ask(draft);
      expect(answer).toMatch(/^TỪ CHỐI: 2 lượt/);
      expect(answer).not.toContain("- 15/01/2027");
      expect(suggestedDate(answer)).toBe("2027-01-16");
      for (const date of ["2027-01-14", "2027-01-15"]) {
        moveDraft(date);
        expect(await ask(draft)).toContain("- 15/01/2027");
      }
      moveDraft("2027-01-16");
      expect(await ask(draft)).not.toMatch(/^TỪ CHỐI/);
    });

    it("ngày gợi ý còn lỗi khác thì nói rõ lỗi, không nói là dùng được", async () => {
      const { slot } = substitute("2027-01-12", 3);
      moveDraft("2027-01-11");
      await change({ kind: "remove", lesson: lessonOf(slot) });
      // Phân công này còn hiệu lực vào ngày 11/01 nhưng không còn vào ngày 13/01.
      const { assignmentId } = slotsOf(draft).find(
        (item) => item.assignmentId !== slot.assignmentId,
      )!;
      const setEnd = (toDate: string | null) =>
        db
          .update(teachingAssignments)
          .set({ toDate })
          .where(eq(teachingAssignments.id, assignmentId))
          .run();
      setEnd("2027-01-12");
      const answer = await ask(draft);
      expect(answer).toMatch(/^TỪ CHỐI: 1 lượt dạy thay đã diễn ra/);
      expect(answer).not.toMatch(SUGGESTED);
      expect(answer).toContain("sớm nhất là 13/01/2027: từ ngày đó không còn vướng lượt dạy thay");
      const [, problem] = answer.split("nhưng còn phải sửa các lỗi sau:\n");
      expect(problem).toContain("phân công đã kết thúc ngày 12/01/2027, trước ngày áp dụng 13/01/2027");

      // Đặt đúng ngày đó thì gặp đúng các lỗi đã nêu; sửa xong thì công bố được.
      moveDraft("2027-01-13");
      expect(await ask(draft)).toBe(
        `TỪ CHỐI: Phải sửa các lỗi sau rồi mới công bố được:\n${problem}`,
      );
      setEnd(null);
      await publish(draft);
      expect(versionRow(draft)?.status).toBe("published");
    });

    it("bản phải ghi lại thành dòng mới (trùng ngày bản khác) vẫn nêu đúng lỗi của ngày gợi ý", async () => {
      await publish(await duplicate("Tạo sau", "2027-01-11"));
      const { slot } = substitute("2027-01-12", 3);
      moveDraft("2027-01-11");
      await change({ kind: "remove", lesson: lessonOf(slot) });
      const { assignmentId } = slotsOf(draft).find(
        (item) => item.assignmentId !== slot.assignmentId,
      )!;
      db.update(teachingAssignments)
        .set({ toDate: "2027-01-12" })
        .where(eq(teachingAssignments.id, assignmentId))
        .run();
      expect(await ask(draft)).toContain("phân công đã kết thúc ngày 12/01/2027");
    });

    it("hôm nay: tính theo giờ hết tiết", async () => {
      const { slot } = substitute("2027-01-13", 4);
      const end = db
        .select()
        .from(periodTimes)
        .where(and(eq(periodTimes.session, slot.session), eq(periodTimes.period, slot.period)))
        .get()!.endTime;
      moveDraft("2027-01-13");
      await change({ kind: "remove", lesson: lessonOf(slot) });
      process.env.E2E_NOW = "07:00";
      expect(await ask(draft)).toContain("SẼ BỊ XÓA");
      process.env.E2E_NOW = end;
      expect(suggestedDate(await ask(draft))).toBe("2027-01-14");
    });

    it("ngày cuối học kỳ thì nói không còn ngày nào dùng được", async () => {
      // Thứ Bảy 22/05/2027 là ngày cuối học kỳ; thứ Bảy không có tiết nên thêm một tiết vào cả hai bản.
      const slot = slotsOf(published).find((item) => item.weekday === 6)!;
      const saturday = { ...lessonOf(slot).cell, weekday: 7 };
      db.update(timetableSlots).set({ weekday: 7 }).where(eq(timetableSlots.id, slot.id)).run();
      const helper = slotsOf(published).find((item) => item.staffId !== slot.staffId)!.staffId;
      db.insert(substitutions)
        .values({
          date: "2027-05-22",
          slotId: slot.id,
          session: saturday.session,
          period: saturday.period,
          absentStaffId: slot.staffId,
          substituteStaffId: helper,
        })
        .run();
      process.env.E2E_TODAY = "2027-05-23";
      const answer = await ask(draft);
      expect(answer).toMatch(/^TỪ CHỐI/);
      expect(answer).toContain("Không còn ngày hiệu lực nào trong học kỳ dùng được");
      expect(answer).not.toMatch(SUGGESTED);
    });

    it("rơi vào ngày trường nghỉ thì không tính là đã diễn ra: hỏi lại rồi xóa", async () => {
      const { slot, row } = substitute("2027-01-12", 3);
      const { schoolYearId } = db.select().from(semesters).get()!;
      const day = { fromDate: "2027-01-12", toDate: "2027-01-12" };
      db.insert(schoolHolidays).values({ schoolYearId, name: "Hội thao", ...day }).run();
      moveDraft("2027-01-11");
      await change({ kind: "remove", lesson: lessonOf(slot) });
      expect(await ask(draft)).toContain("SẼ BỊ XÓA:\n- 12/01/2027");
      await publish(draft);
      expect(subRow(row.id)).toBeUndefined();
    });
  });

  it("nêu tiết mới rơi vào lúc GV nghỉ mà chưa có người dạy thay, không nêu tiết vốn đã có", async () => {
    // Thứ Hai 18/01 GV này nghỉ. Bản mới chuyển một tiết thứ Ba của họ sang chiều thứ Hai.
    const slots = slotsOf(draft);
    const free = (staffId: number, classId: number, cell: TimetableCell) =>
      !slots.some(
        (slot) =>
          cellKey(slot) === cellKey(cell) && (slot.staffId === staffId || slot.classId === classId),
      );
    const afternoon = { weekday: 2, session: "C" as const, period: 4 };
    const mover = slots.find(
      (slot) =>
        slot.weekday === 3 &&
        free(slot.staffId, slot.classId, afternoon) &&
        slots.some((other) => other.weekday === 2 && other.staffId === slot.staffId),
    )!;
    const { staffId } = mover;
    const mondays = slots.filter((slot) => slot.weekday === 2 && slot.staffId === staffId);
    db.insert(leaves).values({ staffId, fromDate: "2027-01-11", toDate: "2027-01-18" }).run();
    expect(await ask(draft)).not.toContain("tiết mới rơi vào lúc giáo viên nghỉ");

    expect(await change({ kind: "move", lesson: lessonOf(mover), to: afternoon })).toMatchObject({
      ok: true,
    });
    const question = await ask(draft);
    expect(question).toMatch(/^1 tiết mới rơi vào lúc giáo viên nghỉ mà chưa có người dạy thay/m);
    expect(question).toMatch(/- 18\/01\/2027, tiết 4 buổi chiều, lớp \w+: .+ nghỉ/);

    // Áp dụng từ ngày đã qua: chỉ xét từ hôm nay (13/01), nên thứ Hai 11/01 không nêu.
    moveDraft("2027-01-11");
    expect(await ask(draft)).toMatch(/^1 tiết mới rơi vào lúc giáo viên nghỉ/m);

    // Chưa có bản nào áp dụng thì tiết nào cũng là mới, trừ tiết đã có người dạy thay.
    moveDraft("2027-01-18");
    await publish(draft);
    const added = slotsOf(draft).find(
      (slot) => slot.staffId === staffId && cellKey(slot) === cellKey(afternoon),
    )!;
    const again = await duplicate("Bản nữa", "2027-01-18", draft);
    expect(await ask(again)).not.toContain("tiết mới rơi vào lúc giáo viên nghỉ");
    db.update(timetableVersions).set({ status: "draft" }).run();
    const count = async () => Number(/^(\d+) tiết mới rơi vào/m.exec(await ask(again))?.[1]);
    expect(await count()).toBe(mondays.length + 1);
    db.insert(substitutions)
      .values({
        date: "2027-01-18",
        slotId: added.id,
        session: added.session,
        period: added.period,
        absentStaffId: staffId,
        substituteStaffId: slots.find((slot) => slot.staffId !== staffId)!.staffId,
      })
      .run();
    expect(await count()).toBe(mondays.length);

    // Hôm đó trường nghỉ thì không có tiết nào.
    const { schoolYearId } = db.select().from(semesters).get()!;
    const day = { fromDate: "2027-01-18", toDate: "2027-01-18" };
    db.insert(schoolHolidays).values({ schoolYearId, name: "Hội thao", ...day }).run();
    expect(await ask(again)).not.toContain("tiết mới rơi vào lúc giáo viên nghỉ");
  });

  it("tiết mới của hôm nay rơi vào lúc GV nghỉ: chỉ nêu tiết chưa hết giờ", async () => {
    // Hôm nay là thứ Tư. Chuyển hai tiết ngày khác của một phân công sang chiều thứ Tư.
    const slots = slotsOf(draft).filter((slot) => slot.weekday !== 4);
    const cells: TimetableCell[] = [
      { weekday: 4, session: "C", period: 3 },
      { weekday: 4, session: "C", period: 4 },
    ];
    const sameAssignment = (slot: (typeof slots)[number]) =>
      slots.filter((item) => item.assignmentId === slot.assignmentId);
    const mover = slots.find((slot) => sameAssignment(slot).length >= 2)!;
    const pair = sameAssignment(mover).slice(0, 2);
    for (const [index, slot] of pair.entries()) {
      expect(await change({ kind: "move", lesson: lessonOf(slot), to: cells[index] })).toMatchObject({
        ok: true,
      });
    }
    const today = { fromDate: "2027-01-13", toDate: "2027-01-13" };
    db.insert(leaves).values({ staffId: mover.staffId, ...today }).run();
    moveDraft("2027-01-13");
    const lines = async () =>
      (await ask(draft))
        .split("\n")
        .filter((line) => /^- 13\/01\/2027, tiết .* nghỉ$/.test(line));
    const endOf = (period: number) =>
      db
        .select()
        .from(periodTimes)
        .where(and(eq(periodTimes.session, "C"), eq(periodTimes.period, period)))
        .get()!.endTime;
    process.env.E2E_NOW = "07:00";
    expect(await lines()).toHaveLength(2);
    process.env.E2E_NOW = endOf(3);
    expect(await lines()).toEqual([expect.stringContaining("tiết 4 buổi chiều")]);
    process.env.E2E_NOW = endOf(4);
    expect(await lines()).toEqual([]);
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
    for (const action of [...Object.values(actions), ...Object.values(publishing)]) {
      expect(await action({})).toEqual({ ok: false, message: "Cấm." });
    }
    for (const query of [getSheetLoader, () => getTimetable(1), () => listVersions(1)]) {
      await expect(query()).rejects.toThrow("Cấm.");
    }
  });
});
