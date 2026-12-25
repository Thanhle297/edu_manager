/** Chạy trên một file SQLite tạm, gọi trong transaction như trang Phân công sẽ gọi. */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import {
  classes,
  semesters,
  staff,
  subjects,
  teachingAssignments,
  timetableSlots,
  timetableVersions,
} from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/test-db";
import { addDays, cellKey, cellLabel, createSchedule, eachDate } from "@/domain";
import { duplicateVersion } from "./actions";
import { draftDigest } from "./change";
import { publishVersion } from "./publish-actions";
import { getSheetLoader, getTimetable } from "./queries";
import { createReplacementDraft, timetableImpact } from "./replacement";
import { createVersionSchema } from "./schemas";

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

/** Thứ Hai; bản mẫu áp dụng từ 11/01/2027. */
const DATE = "2027-01-25";

let test: TestDb;
let db: Db;
let published: number;
/** Phân công có từ hai tiết trở lên, cùng các tiết của nó. */
let old: Assignment;
let cells: (typeof timetableSlots.$inferSelect)[];

const slotsOf = (versionId: number) =>
  db.select().from(timetableSlots).where(eq(timetableSlots.versionId, versionId)).all();
const contentOf = (versionId: number) =>
  slotsOf(versionId)
    .map((slot) => `${slot.assignmentId}/${slot.classId}/${slot.staffId}@${cellKey(slot)}`)
    .sort();
const versionCount = () => db.select().from(timetableVersions).all().length;

beforeEach(() => {
  process.env.E2E_TODAY = "2027-01-13";
  test = createTestDb({ seed: true });
  db = test.db;
  state.db = db;
  published = db.select().from(timetableVersions).get()!.id;
  const slots = slotsOf(published);
  const { assignmentId } = slots.find((slot) =>
    slots.some((other) => other !== slot && other.assignmentId === slot.assignmentId),
  )!;
  old = db.select().from(teachingAssignments).where(eq(teachingAssignments.id, assignmentId)).get()!;
  cells = slots.filter((slot) => slot.assignmentId === old.id);
});
afterEach(() => {
  delete process.env.E2E_TODAY;
  test.cleanup();
});

/** GV khác không có tiết nào trùng giờ (`clashes` là 0) hoặc trùng đúng số tiết đã cho. */
function teacherWith(clashes: number): number {
  const slots = slotsOf(published);
  const taken = new Set(cells.map(cellKey));
  const found = db
    .select()
    .from(staff)
    .where(eq(staff.kind, "teacher"))
    .all()
    .find(
      ({ id }) =>
        id !== old.staffId &&
        slots.filter((slot) => slot.staffId === id && taken.has(cellKey(slot))).length === clashes,
    );
  if (!found) throw new Error(`không có GV trùng ${clashes} tiết`);
  return found.id;
}

type Assignment = typeof teachingAssignments.$inferSelect;

/**
 * Với từng cặp: đóng phân công cũ, mở phân công mới cho GV kia từ `date`; rồi tạo bản nháp. Tất cả trong
 * một transaction như trang Phân công.
 */
async function replaceAll(changes: [assignment: Assignment, staffId: number][], date = DATE) {
  const load = await getSheetLoader();
  return db.transaction(
    (tx) => {
      const created = changes.map(([{ id, ...row }, staffId]) => {
        tx.update(teachingAssignments)
          .set({ toDate: addDays(date, -1) })
          .where(eq(teachingAssignments.id, id))
          .run();
        return tx
          .insert(teachingAssignments)
          .values({ ...row, staffId, fromDate: date })
          .returning()
          .get();
      });
      const pairs = changes.map(([{ id }], index) => ({
        fromAssignmentId: id,
        toAssignmentId: created[index].id,
      }));
      return { draft: createReplacementDraft(tx, load, { pairs, date }), created };
    },
    { behavior: "immediate" },
  );
}

async function replace(staffId: number) {
  const { draft, created } = await replaceAll([[old, staffId]]);
  return { draft, created: created[0] };
}

async function publish(id: number) {
  const send = async (confirmed: string | null) => {
    const sheet = (await getTimetable(id))!;
    const expected = draftDigest(sheet.version, sheet.slots);
    return publishVersion({ id, expected, confirmed });
  };
  const asked = await send(null);
  if (asked.ok) throw new Error("đáng lẽ phải hỏi lại");
  return send(asked.fieldErrors?.confirm ?? null);
}

/** GV dạy các tiết đó của lớp trong tuần bắt đầu từ `monday`, theo bản TKB áp dụng từng ngày. */
function teachersInWeek(monday: string): number[] {
  const schedule = createSchedule({
    semesters: db.select().from(semesters).all(),
    versions: db.select().from(timetableVersions).all(),
    slots: db.select().from(timetableSlots).all(),
    holidays: [],
  });
  const wanted = new Set(cells.map(cellKey));
  return eachDate(monday, addDays(monday, 5)).flatMap((date) =>
    schedule
      .slotsOn(date)
      .filter((slot) => slot.classId === old.classId && wanted.has(cellKey(slot)))
      .map((slot) => slot.staffId),
  );
}

describe("createReplacementDraft", () => {
  it("chuyển đủ tiết sang GV mới, các tiết khác giữ nguyên, không tự công bố", async () => {
    const before = contentOf(published);
    const staffId = teacherWith(0);
    const { draft, created } = await replace(staffId);
    expect(draft).toMatchObject({ moved: cells.length, unplaced: [] });
    expect(draft!.name).toMatch(/^Đổi giáo viên .+ lớp .+ từ 25\/01\/2027$/);
    expect(
      db.select().from(timetableVersions).where(eq(timetableVersions.id, draft!.id)).get(),
    ).toMatchObject({ status: "draft", effectiveFrom: DATE, name: draft!.name });
    expect(contentOf(published)).toEqual(before);
    expect(contentOf(draft!.id)).toEqual(
      before
        .map((line) =>
          line.replace(
            `${old.id}/${old.classId}/${old.staffId}@`,
            `${created.id}/${old.classId}/${staffId}@`,
          ),
        )
        .sort(),
    );
  });

  it("công bố bản nháp xong: trước ngày đổi vẫn là GV cũ, từ ngày đổi là GV mới", async () => {
    const staffId = teacherWith(0);
    const { draft } = await replace(staffId);
    const everyLesson = (id: number) => cells.map(() => id);
    expect(teachersInWeek(DATE)).toEqual(everyLesson(old.staffId));
    expect(await publish(draft!.id)).toMatchObject({ ok: true });
    expect(teachersInWeek(addDays(DATE, -7))).toEqual(everyLesson(old.staffId));
    expect(teachersInWeek(DATE)).toEqual(everyLesson(staffId));
  });

  it("GV mới đang bận thì để trống tiết đó, nêu lý do và hiện là chưa xếp", async () => {
    const staffId = teacherWith(1);
    const busy = slotsOf(published).filter((slot) => slot.staffId === staffId).map(cellKey);
    const clash = cells.find((slot) => busy.includes(cellKey(slot)))!;
    const { draft, created } = await replace(staffId);
    expect(draft).toMatchObject({ moved: cells.length - 1 });
    expect(draft!.unplaced).toHaveLength(1);
    expect(draft!.unplaced[0]).toContain(`, ${cellLabel(clash)}: `);
    expect(draft!.unplaced[0]).toMatch(/đang dạy lớp \w+ tiết này$/);
    const slots = slotsOf(draft!.id);
    expect(slots).toHaveLength(slotsOf(published).length - 1);
    expect(slots.some((slot) => slot.classId === old.classId && cellKey(slot) === cellKey(clash))).toBe(
      false,
    );
    expect(slots.filter((slot) => slot.assignmentId === created.id)).toHaveLength(cells.length - 1);
  });

  it("phân công mới ít tiết hơn thì chỉ chuyển đủ số tiết của nó", async () => {
    old = { ...old, periodsPerWeek: 1 };
    const { draft } = await replace(teacherWith(0));
    expect(draft).toMatchObject({ moved: 1 });
    expect(draft!.unplaced).toHaveLength(cells.length - 1);
    expect(draft!.unplaced[0]).toContain("Đã xếp đủ 1/1 tiết");
  });

  it("phân công khác đã hết hiệu lực vẫn giữ tiết, và bản nháp không công bố được", async () => {
    const other = slotsOf(published).find((slot) => slot.assignmentId !== old.id)!;
    db.update(teachingAssignments)
      .set({ toDate: "2027-01-20" })
      .where(eq(teachingAssignments.id, other.assignmentId))
      .run();
    const { draft } = await replace(teacherWith(0));
    const kept = (versionId: number) =>
      slotsOf(versionId).filter((slot) => slot.assignmentId === other.assignmentId).length;
    expect(kept(draft!.id)).toBe(kept(published));
    expect(await publish(draft!.id)).toMatchObject({
      ok: false,
      message: expect.stringContaining("phân công đã kết thúc ngày 20/01/2027"),
    });
  });

  it.each([
    [
      "bản áp dụng không có tiết của phân công cũ",
      () => db.delete(timetableSlots).where(eq(timetableSlots.assignmentId, old.id)).run(),
    ],
    [
      "chưa công bố bản nào",
      () => db.update(timetableVersions).set({ status: "draft" }).run(),
    ],
  ])("%s thì không tạo gì", async (_, prepare) => {
    const staffId = teacherWith(0);
    const count = versionCount();
    prepare();
    expect((await replace(staffId)).draft).toBeNull();
    expect(versionCount()).toBe(count);
  });
});

describe("createReplacementDraft với nhiều phân công cùng ngày", () => {
  const staffId = (code: string) =>
    db.select().from(staff).where(eq(staff.code, code)).get()!.id;
  const removeSlots = (where: (slot: (typeof cells)[number]) => boolean) => {
    for (const slot of slotsOf(published).filter(where)) {
      db.delete(timetableSlots).where(eq(timetableSlots.id, slot.id)).run();
    }
  };
  /** GV03 dạy Toán sáu lớp; ba lớp đầu giao GV04, ba lớp sau giao GV15. */
  function split() {
    const leaving = db
      .select()
      .from(teachingAssignments)
      .where(eq(teachingAssignments.staffId, staffId("GV03")))
      .all();
    expect(leaving).toHaveLength(6);
    return leaving.map((item, index): [Assignment, number] => [
      item,
      staffId(index < 3 ? "GV04" : "GV15"),
    ]);
  }

  it("hai GV đổi lớp cho nhau, đang dạy cùng một tiết: không bị báo trùng", async () => {
    const slots = slotsOf(published);
    const [first, second] = slots
      .flatMap((a) => slots.map((b) => [a, b] as const))
      .find(
        ([a, b]) =>
          cellKey(a) === cellKey(b) && a.staffId !== b.staffId && a.classId !== b.classId,
      )!;
    const both = [first.assignmentId, second.assignmentId];
    // Chỉ giữ tiết của hai phân công này cho hai GV, để mọi vướng mắc nếu có đều do việc đổi chéo.
    removeSlots(
      (slot) =>
        [first.staffId, second.staffId].includes(slot.staffId) && !both.includes(slot.assignmentId),
    );
    const [a, b] = both.map(
      (id) =>
        db.select().from(teachingAssignments).where(eq(teachingAssignments.id, id)).get()!,
    );
    const before = contentOf(published);
    const { draft, created } = await replaceAll([
      [a, b.staffId],
      [b, a.staffId],
    ]);
    expect(draft!.unplaced).toEqual([]);
    const swapped = new Map([
      [`${a.id}/${a.classId}/${a.staffId}`, `${created[0].id}/${a.classId}/${b.staffId}`],
      [`${b.id}/${b.classId}/${b.staffId}`, `${created[1].id}/${b.classId}/${a.staffId}`],
    ]);
    expect(contentOf(draft!.id)).toEqual(
      before
        .map((line) => {
          const [who, cell] = line.split("@");
          return `${swapped.get(who) ?? who}@${cell}`;
        })
        .sort(),
    );
  });

  it("hai GV cũ cùng giờ giao cho một người: tiết sau để trống, nêu đúng là vướng tiết vừa nhận", async () => {
    const slots = slotsOf(published);
    const [first, second] = slots
      .flatMap((a) => slots.map((b) => [a, b] as const))
      .find(([a, b]) => cellKey(a) === cellKey(b) && a.staffId !== b.staffId)!;
    // Người nhận chưa có tiết nào, nên mọi vướng mắc đều do các tiết vừa nhận.
    const receiver = db
      .select()
      .from(staff)
      .where(eq(staff.kind, "teacher"))
      .all()
      .find(({ id }) => id !== first.staffId && id !== second.staffId)!;
    removeSlots((slot) => slot.staffId === receiver.id);
    const byId = (id: number) =>
      db.select().from(teachingAssignments).where(eq(teachingAssignments.id, id)).get()!;
    const { draft } = await replaceAll([
      [byId(first.assignmentId), receiver.id],
      [byId(second.assignmentId), receiver.id],
    ]);
    const className = (id: number) => db.select().from(classes).where(eq(classes.id, id)).get()!.name;
    const line = draft!.unplaced.find((item) => item.includes(`, ${cellLabel(second)}: `));
    expect(line).toContain(`lớp ${className(second.classId)}, `);
    expect(line).toMatch(
      new RegExp(`: ${receiver.fullName} vừa nhận tiết của lớp ${className(first.classId)} cùng giờ này$`),
    );
  });

  it("một GV nghỉ, nhiều lớp chia cho hai người: đúng một bản nháp, công bố được", async () => {
    const changes = split();
    const receivers = changes.map(([, id]) => id);
    removeSlots((slot) => receivers.includes(slot.staffId));
    const count = versionCount();
    const { draft, created } = await replaceAll(changes);
    expect(versionCount()).toBe(count + 1);
    expect(draft).toMatchObject({
      name: "Đổi giáo viên 6 phân công từ 25/01/2027",
      moved: 24,
      unplaced: [],
    });
    const byAssignment = (versionId: number, id: number) =>
      slotsOf(versionId)
        .filter((slot) => slot.assignmentId === id)
        .map((slot) => `${slot.classId}@${cellKey(slot)}`)
        .sort();
    changes.forEach(([{ id }, receiver], index) => {
      expect(created[index].staffId).toBe(receiver);
      expect(byAssignment(draft!.id, created[index].id)).toEqual(byAssignment(published, id));
    });
    expect(slotsOf(draft!.id).some((slot) => slot.staffId === staffId("GV03"))).toBe(false);
    expect(await publish(draft!.id)).toMatchObject({ ok: true });
  });

  it("đổi hai lần cùng ngày thì sửa tiếp vào bản nháp đang có, và công bố được", async () => {
    const changes = split();
    const receivers = changes.map(([, id]) => id);
    removeSlots((slot) => receivers.includes(slot.staffId));
    const count = versionCount();
    const { draft: first } = await replaceAll(changes.slice(0, 3));
    const { draft: second, created } = await replaceAll(changes.slice(3));
    expect(first).toMatchObject({ reused: false, moved: 12 });
    expect(second).toMatchObject({ reused: true, moved: 12, id: first!.id, name: first!.name });
    expect(versionCount()).toBe(count + 1);
    expect(slotsOf(first!.id).some((slot) => slot.staffId === staffId("GV03"))).toBe(false);
    for (const item of created) {
      expect(slotsOf(first!.id).filter((slot) => slot.assignmentId === item.id)).toHaveLength(4);
    }
    expect(await publish(first!.id)).toMatchObject({ ok: true });
  });

  it("nhiều bản nháp cùng ngày còn tiết thì sửa bản mới nhất", async () => {
    const [change, next] = split();
    const older = await duplicateVersion({ sourceId: published, name: "Cũ", effectiveFrom: DATE });
    const newer = await duplicateVersion({ sourceId: published, name: "Mới", effectiveFrom: DATE });
    if (!older.ok || !newer.ok) throw new Error("không nhân bản được");
    const before = contentOf(older.data.id);
    removeSlots((slot) => slot.staffId === next[1]);
    const count = versionCount();
    const { draft } = await replaceAll([change]);
    expect(draft).toMatchObject({ reused: true, id: newer.data.id, name: "Mới" });
    expect(versionCount()).toBe(count);
    expect(contentOf(older.data.id)).toEqual(before);
  });

  it("một phần trùng giờ thì để trống đúng phần đó, nêu rõ môn, lớp và tiết", async () => {
    const changes = split();
    const slots = slotsOf(published);
    const className = (id: number) => db.select().from(classes).where(eq(classes.id, id)).get()!.name;
    const clashes = changes.flatMap(([{ id }, receiver]) => {
      const busy = new Set(slots.filter((slot) => slot.staffId === receiver).map(cellKey));
      return slots
        .filter((slot) => slot.assignmentId === id && busy.has(cellKey(slot)))
        .map((slot) => `Toán lớp ${className(slot.classId)}, ${cellLabel(slot)}`);
    });
    expect(clashes.length).toBeGreaterThan(1);
    const { draft } = await replaceAll(changes);
    expect(draft!.unplaced.map((line) => line.split(": ")[0]).sort()).toEqual(clashes.sort());
    for (const line of draft!.unplaced) expect(line).toMatch(/: .+ đang dạy lớp \w+ tiết này$/);
    expect(draft!.moved).toBe(24 - clashes.length);
    expect(slotsOf(draft!.id)).toHaveLength(slots.length - clashes.length);
  });

  it("phân công không có tiết thì bỏ qua; tên dài nhất vẫn hợp lệ", async () => {
    const [[empty, receiver], [taught]] = split();
    removeSlots(
      (slot) => slot.assignmentId === empty.id || (slot.staffId === receiver && slot.assignmentId !== taught.id),
    );
    const longest = "M".repeat(20);
    db.update(subjects).set({ shortName: longest }).where(eq(subjects.id, taught.subjectId)).run();
    db.update(classes).set({ name: longest }).where(eq(classes.id, taught.classId)).run();
    const { draft } = await replaceAll([
      [empty, receiver],
      [taught, receiver],
    ]);
    expect(draft).toMatchObject({ moved: 4, unplaced: [] });
    const { name } = draft!;
    expect(name).toBe(`Đổi giáo viên ${longest} lớp ${longest} từ 25/01/2027`);
    expect(createVersionSchema.safeParse({ semesterId: 1, name, effectiveFrom: DATE }).success).toBe(true);
  });
});

describe("timetableImpact", () => {
  const impact = (date: string, assignmentIds = [old.id]) =>
    timetableImpact(db, { assignmentIds, date });

  async function duplicate(name: string, effectiveFrom: string) {
    const result = await duplicateVersion({ sourceId: published, name, effectiveFrom });
    if (!result.ok) throw new Error(result.message);
    return result.data.id;
  }
  const setPublished = (id: number) =>
    db.update(timetableVersions).set({ status: "published" }).where(eq(timetableVersions.id, id)).run();

  it("nêu bản đang áp dụng, bản công bố sau đó và bản nháp từ ngày đó còn tiết", async () => {
    const periods = cells.length;
    const ids = {
      early: await duplicate("Nháp trước ngày đổi", "2027-01-24"),
      draft: await duplicate("Nháp đúng ngày đổi", DATE),
      replaced: await duplicate("Bị thay thế", "2027-03-01"),
      later: await duplicate("Từ tháng 3", "2027-03-01"),
      empty: await duplicate("Không có tiết", "2027-04-05"),
    };
    setPublished(ids.replaced);
    setPublished(ids.later);
    db.delete(timetableSlots).where(eq(timetableSlots.versionId, ids.empty)).run();

    const { current, later, drafts } = impact(DATE);
    expect(current).toMatchObject({ id: published, effectiveFrom: "2027-01-11", periods });
    expect(later).toEqual([
      { id: ids.later, name: "Từ tháng 3", effectiveFrom: "2027-03-01", periods },
    ]);
    expect(drafts).toEqual([
      { id: ids.draft, name: "Nháp đúng ngày đổi", effectiveFrom: DATE, periods },
    ]);
    // Đúng ngày bản sau áp dụng thì chính nó là bản hiện hành.
    expect(impact("2027-03-01")).toMatchObject({ current: { id: ids.later }, later: [], drafts: [] });
  });

  it("nhiều phân công thì cộng số tiết", () => {
    const [other] = slotsOf(published).filter((slot) => slot.assignmentId !== old.id);
    const total = slotsOf(published).filter((slot) =>
      [old.id, other.assignmentId].includes(slot.assignmentId),
    ).length;
    expect(total).toBeGreaterThan(cells.length);
    expect(impact(DATE, [old.id, other.assignmentId]).current).toMatchObject({ periods: total });
    expect(impact(DATE, []).current).toMatchObject({ periods: 0 });
  });

  it("chưa có bản công bố nào áp dụng thì `current` là null", () => {
    db.delete(timetableSlots).where(eq(timetableSlots.assignmentId, old.id)).run();
    expect(impact(DATE)).toMatchObject({ current: { periods: 0 }, later: [], drafts: [] });
    db.update(timetableVersions).set({ status: "draft" }).run();
    expect(impact(DATE)).toEqual({ current: null, later: [], drafts: [] });
  });
});
