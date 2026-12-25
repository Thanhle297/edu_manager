/** Chạy Server Action trên một file SQLite tạm; chỉ thay phần phiên đăng nhập và bộ nhớ đệm của Next. */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db/client";
import {
  classes,
  semesters,
  staff,
  subjects,
  substitutions,
  teachingAssignments,
  timetableSlots,
  timetableVersions,
} from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/test-db";
import { cellKey } from "@/domain";
import { insertDraft } from "@/features/timetable/replacement";
import type { ActionResult } from "@/lib/action";
import { ForbiddenError, requireAdmin } from "@/server/authz";
import * as actions from "./actions";
import { cellDigest, seenOf } from "./board";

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

/** Thứ Hai; bản TKB mẫu áp dụng từ 11/01/2027. */
const DATE = "2027-01-25";

let test: TestDb;
let db: Db;
let semester: typeof semesters.$inferSelect;
let published: number;

type Assignment = typeof teachingAssignments.$inferSelect;

beforeEach(() => {
  process.env.E2E_TODAY = "2027-01-13";
  test = createTestDb({ seed: true });
  db = test.db;
  state.db = db;
  semester = db.select().from(semesters).where(eq(semesters.number, 2)).get()!;
  published = db.select().from(timetableVersions).get()!.id;
});

afterEach(() => {
  delete process.env.E2E_TODAY;
  vi.mocked(requireAdmin).mockReset();
  test.cleanup();
});

const staffId = (code: string) => db.select().from(staff).where(eq(staff.code, code)).get()!.id;
const classId = (name: string) => db.select().from(classes).where(eq(classes.name, name)).get()!.id;
const subjectId = (code: string) =>
  db.select().from(subjects).where(eq(subjects.code, code)).get()!.id;
const rowsOf = (className: string, subject: string, semesterId = semester.id) =>
  db
    .select()
    .from(teachingAssignments)
    .where(
      and(
        eq(teachingAssignments.semesterId, semesterId),
        eq(teachingAssignments.classId, classId(className)),
        eq(teachingAssignments.subjectId, subjectId(subject)),
      ),
    )
    .orderBy(teachingAssignments.id)
    .all();
/** Toán lớp 6A của GV03. */
const math = () => rowsOf("6A", "TOAN")[0];
const slotsOf = (versionId: number) =>
  db.select().from(timetableSlots).where(eq(timetableSlots.versionId, versionId)).all();
const slotsFor = (assignmentId: number) =>
  db.select().from(timetableSlots).where(eq(timetableSlots.assignmentId, assignmentId)).all();
const contentOf = (versionId: number) =>
  slotsOf(versionId)
    .map((slot) => `${slot.assignmentId}/${slot.staffId}@${slot.classId}:${cellKey(slot)}`)
    .sort();
const allRows = () => db.select().from(teachingAssignments).all();
const versionCount = () => db.select().from(timetableVersions).all().length;

/** GV không có tiết nào trùng giờ với phân công (`clashes` là false) hoặc có trùng. */
function teacher(row: Assignment, clashes: boolean): number {
  const taken = new Set(slotsFor(row.id).map(cellKey));
  const busy = slotsOf(published).filter((slot) => taken.has(cellKey(slot)));
  return db
    .select()
    .from(staff)
    .where(eq(staff.kind, "teacher"))
    .all()
    .find(
      ({ id }) => id !== row.staffId && busy.some((slot) => slot.staffId === id) === clashes,
    )!.id;
}

const message = (result: ActionResult<unknown>) => (result.ok ? "" : result.message);

/** Gửi lần đầu, lấy câu hỏi rồi gửi lại đúng câu đó. */
async function agree<D>(
  send: (confirmed: string | null) => Promise<ActionResult<D>>,
): Promise<{ question: string; data: D }> {
  const asked = await send(null);
  const question = asked.ok ? undefined : asked.fieldErrors?.confirm;
  if (!question) throw new Error(`đáng lẽ phải hỏi lại: ${JSON.stringify(asked)}`);
  const done = await send(question);
  if (!done.ok) throw new Error(done.message);
  return { question, data: done.data };
}

const update = (row: Assignment, values: Partial<Assignment>, confirmed: string | null = null) => {
  const { staffId, periodsPerWeek, fromDate, toDate } = { ...row, ...values };
  return actions.updateAssignment({
    id: row.id,
    staffId,
    periodsPerWeek,
    fromDate,
    toDate,
    seen: seenOf(row),
    confirmed,
  });
};
const remove = (row: Assignment, confirmed: string | null = null) =>
  actions.deleteAssignment({ id: row.id, seen: seenOf(row), confirmed });
const replace = (
  changes: [row: Assignment, teacher: number][],
  confirmed: string | null = null,
  date = DATE,
) =>
  actions.replaceTeacher({
    semesterId: semester.id,
    date,
    changes: changes.map(([row, id]) => ({ assignmentId: row.id, staffId: id, seen: seenOf(row) })),
    confirmed,
  });

describe("quyền", () => {
  it("mọi action đều từ chối người không phải BGH và không ghi gì", async () => {
    vi.mocked(requireAdmin).mockRejectedValue(new ForbiddenError());
    const before = allRows();
    for (const run of Object.values(actions)) {
      expect(await run({})).toMatchObject({ ok: false, message: new ForbiddenError().message });
    }
    expect(allRows()).toEqual(before);
  });
});

describe("createAssignment", () => {
  const add = (values: object = {}, seen = cellDigest(rowsOf("6A", "TOAN"))) =>
    actions.createAssignment({
      semesterId: semester.id,
      classId: classId("6A"),
      subjectId: subjectId("TOAN"),
      staffId: staffId("GV04"),
      periodsPerWeek: 1,
      fromDate: null,
      toDate: null,
      seen,
      ...values,
    });

  it("thêm GV thứ hai cho một môn, ngày để trống hoặc trong học kỳ", async () => {
    expect(await add({ fromDate: "2027-03-01", toDate: "" })).toMatchObject({ ok: true });
    expect(rowsOf("6A", "TOAN")[1]).toMatchObject({ fromDate: "2027-03-01", toDate: null });
  });

  it("không cho chồng ngày của cùng GV, được phép nối tiếp", async () => {
    const dup = await add({ staffId: staffId("GV03"), fromDate: "2027-03-01" });
    expect(message(dup)).toContain("thời gian trùng nhau");
    db.update(teachingAssignments)
      .set({ toDate: "2027-02-28" })
      .where(eq(teachingAssignments.id, math().id))
      .run();
    expect(await add({ staffId: staffId("GV03"), fromDate: "2027-03-01" })).toMatchObject({
      ok: true,
    });
  });

  it.each([
    [{ fromDate: "2027-01-10" }, "nằm trong học kỳ"],
    [{ toDate: "2027-06-01" }, "nằm trong học kỳ"],
    [{ fromDate: "2027-03-02", toDate: "2027-03-01" }, "Ngày kết thúc"],
    [{ periodsPerWeek: 0.3 }, "bội số"],
    [{ staffId: 9999 }, "đang hoạt động"],
  ])("từ chối %o", async (values, text) => {
    const before = allRows();
    expect(message(await add(values))).toContain(text);
    expect(allRows()).toEqual(before);
  });

  it("ô đã bị người khác sửa thì từ chối", async () => {
    const seen = cellDigest(rowsOf("6A", "TOAN"));
    db.update(teachingAssignments)
      .set({ periodsPerWeek: 3 })
      .where(eq(teachingAssignments.id, math().id))
      .run();
    expect(message(await add({}, seen))).toContain("người khác thay đổi");
  });
});

describe("updateAssignment", () => {
  it("đã có trong TKB thì hỏi lại kèm số tiết từng bản; đổi GV kéo theo tiết", async () => {
    const row = math();
    const next = teacher(row, false);
    const { question } = await agree((confirmed) => update(row, { staffId: next }, confirmed));
    expect(question).toContain('Bản đã công bố "TKB số 1 học kỳ 2" (từ 11/01/2027): 4 tiết');
    expect(math().staffId).toBe(next);
    expect(slotsFor(row.id).map((slot) => slot.staffId)).toEqual([next, next, next, next]);
  });

  it("câu hỏi nêu giá trị cũ, mới nên lời đồng ý không dùng được cho thay đổi khác", async () => {
    const row = math();
    const asked = await update(row, { periodsPerWeek: 2 });
    const question = asked.ok ? "" : asked.fieldErrors!.confirm;
    expect(question).toContain("- Số tiết mỗi tuần: 4 → 2");
    const other = await update(row, { staffId: teacher(row, false) }, question);
    expect(other.ok).toBe(false);
    expect(other.ok ? "" : other.fieldErrors!.confirm).toContain("- Giáo viên: Lê Minh Đức → ");
    expect(math()).toEqual(row);
  });

  it("giảm số tiết thì nêu từng bản dư bao nhiêu, không nói tiết tự đổi theo", async () => {
    const row = math();
    insertDraft(
      db,
      { semesterId: semester.id, name: "Nháp thử", effectiveFrom: DATE },
      slotsOf(published),
    );
    const { question } = await agree((confirmed) => update(row, { periodsPerWeek: 2 }, confirmed));
    expect(question).toContain('- Bản đã công bố "TKB số 1 học kỳ 2": dư 2 tiết');
    expect(question).toContain('- Bản nháp "Nháp thử": dư 2 tiết');
    expect(question).toContain("cần công bố bản thời khóa biểu mới đã gỡ bớt");
    expect(question).not.toContain("chuyển sang giáo viên mới");
    expect(slotsFor(row.id)).toHaveLength(8);
  });

  it("đổi ngày để lượt dạy thay ra ngoài thì nêu số lượt và khoảng ngày", async () => {
    const row = math();
    const slot = slotsFor(row.id)[0];
    // Hai tuần liền của tháng 3, đúng thứ của tiết đó (thứ Hai là 01/03/2027).
    const days = [slot.weekday - 1, slot.weekday + 6].map((day) => String(day).padStart(2, "0"));
    for (const day of days) {
      db.insert(substitutions)
        .values({
          date: `2027-03-${day}`,
          slotId: slot.id,
          session: slot.session,
          period: slot.period,
          absentStaffId: row.staffId,
          substituteStaffId: teacher(row, false),
        })
        .run();
    }
    const { question } = await agree((confirmed) => update(row, { toDate: "2027-02-28" }, confirmed));
    expect(question).toContain(
      `2 lượt dạy thay (từ ${days[0]}/03/2027 đến ${days[1]}/03/2027) nằm ngoài`,
    );
    expect(question).toContain("vẫn được giữ cho tới khi công bố");
    expect(db.select().from(substitutions).all()).toHaveLength(2);
  });

  it("GV mới trùng giờ thì từ chối và nêu tiết", async () => {
    const row = math();
    const result = await update(row, { staffId: teacher(row, true) });
    expect(message(result)).toMatch(/bị trùng giờ:\n- Bản "TKB số 1 học kỳ 2", Thứ .+ đang dạy lớp/);
    expect(math()).toEqual(row);
  });

  it("tiết đã có dạy thay thì từ chối, gợi ý đổi từ ngày", async () => {
    const row = math();
    const slot = slotsFor(row.id)[0];
    db.insert(substitutions)
      .values({
        date: `2027-01-${16 + slot.weekday}`,
        slotId: slot.id,
        session: slot.session,
        period: slot.period,
        absentStaffId: row.staffId,
        substituteStaffId: teacher(row, false),
      })
      .run();
    const result = await update(row, { staffId: teacher(row, false) });
    expect(message(result)).toContain('"Đổi giáo viên từ ngày"');
    expect(math().staffId).toBe(row.staffId);
  });

  it("đổi ngày làm bản đã công bố còn tiết ngoài thời gian thì nói cần công bố bản mới", async () => {
    const row = math();
    const { question } = await agree((confirmed) => update(row, { toDate: "2027-03-31" }, confirmed));
    expect(question).toContain("Cần công bố bản thời khóa biểu mới");
    expect(math().toDate).toBe("2027-03-31");
  });

  it("chưa có tiết thì lưu luôn; người khác vừa sửa thì từ chối", async () => {
    db.delete(timetableSlots).run();
    const row = math();
    expect(await update(row, { periodsPerWeek: 5 })).toMatchObject({ ok: true });
    expect(message(await update(row, { periodsPerWeek: 3 }))).toContain("người khác thay đổi");
    expect(math().periodsPerWeek).toBe(5);
  });
});

describe("deleteAssignment", () => {
  it("có trong bản đã công bố thì từ chối, gợi ý đặt ngày kết thúc", async () => {
    const result = await remove(math());
    expect(message(result)).toContain("đã công bố");
    expect(message(result)).toContain("ngày kết thúc");
    expect(math()).toBeDefined();
  });

  it("chỉ ở bản nháp thì hỏi lại kèm số tiết rồi gỡ cả tiết", async () => {
    const row = math();
    db.update(timetableVersions).set({ status: "draft" }).run();
    const total = slotsOf(published).length;
    const { question } = await agree((confirmed) => remove(row, confirmed));
    expect(question).toContain("4 tiết trong bản nháp");
    expect(slotsOf(published)).toHaveLength(total - 4);
    expect(rowsOf("6A", "TOAN")).toEqual([]);
  });

  it("không có tiết thì xóa sau khi xác nhận", async () => {
    db.delete(timetableSlots).run();
    const { question } = await agree((confirmed) => remove(math(), confirmed));
    expect(question).toContain("Xóa phân công Toán lớp 6A của Lê Minh Đức");
    expect(rowsOf("6A", "TOAN")).toEqual([]);
  });
});

describe("replaceTeacher", () => {
  it("đóng phân công cũ, mở phân công mới, tạo bản nháp, không đụng bản đã công bố", async () => {
    const row = math();
    const next = teacher(row, false);
    const before = contentOf(published);
    const { question, data } = await agree((confirmed) => replace([[row, next]], confirmed));
    expect(rowsOf("6A", "TOAN")).toMatchObject([
      { staffId: row.staffId, fromDate: null, toDate: "2027-01-24" },
      { staffId: next, fromDate: DATE, toDate: null, periodsPerWeek: 4 },
    ]);
    expect(question).toContain('Bản đang áp dụng "TKB số 1 học kỳ 2": 4 tiết bị ảnh hưởng.');
    expect(question).toContain("Sẽ tạo bản nháp");
    expect(question).not.toContain("đã qua");
    expect(data.draft).toMatchObject({ reused: false, unplaced: 0 });
    expect(contentOf(published)).toEqual(before);
    expect(slotsOf(data.draft!.id).filter((slot) => slot.staffId === next).length).toBeGreaterThan(3);
  });

  it("chưa đồng ý thì không ghi gì", async () => {
    const before = allRows();
    const count = versionCount();
    expect(await replace([[math(), teacher(math(), false)]])).toMatchObject({ ok: false });
    expect(await replace([[math(), teacher(math(), false)]], "câu khác")).toMatchObject({
      ok: false,
    });
    expect(allRows()).toEqual(before);
    expect(versionCount()).toBe(count);
  });

  it("GV mới bận thì nêu tiết để trống; ngày đã qua và bản công bố sau đó được cảnh báo", async () => {
    const row = math();
    const next = teacher(row, true);
    const later = insertDraft(
      db,
      { semesterId: semester.id, name: "Từ tháng 3", effectiveFrom: "2027-03-01" },
      slotsOf(published),
    );
    db.update(timetableVersions)
      .set({ status: "published" })
      .where(eq(timetableVersions.id, later.id))
      .run();
    process.env.E2E_TODAY = "2027-02-01";
    const asked = await replace([[row, next]]);
    const question = asked.ok ? "" : asked.fieldErrors!.confirm;
    expect(question).toContain("tiết phải để trống:");
    expect(question).toContain("đang dạy lớp");
    expect(question).toContain('phải sửa riêng:\n- "Từ tháng 3" (từ 01/03/2027): 4 tiết');
    expect(question).toContain("Ngày 25/01/2027 đã qua");
  });

  it("nhiều lớp chia hai người; đổi lần nữa cùng ngày thì sửa tiếp bản nháp", async () => {
    const [a, b, c] = ["6A", "6B", "7A"].map((name) => rowsOf(name, "TOAN")[0]);
    const count = versionCount();
    const first = await agree((confirmed) =>
      replace(
        [
          [a, staffId("GV04")],
          [b, staffId("GV15")],
        ],
        confirmed,
      ),
    );
    const second = await agree((confirmed) => replace([[c, staffId("GV04")]], confirmed));
    expect(second.question).toContain("Sẽ sửa tiếp bản nháp");
    expect(second.data.draft).toMatchObject({ reused: true, id: first.data.draft!.id });
    expect(versionCount()).toBe(count + 1);
    const old = new Set([a.id, b.id, c.id]);
    expect(slotsOf(first.data.draft!.id).filter((slot) => old.has(slot.assignmentId))).toEqual([]);
  });

  it("đổi ở ngày sau khi bản nháp trước chưa công bố thì báo bản mới chưa công bố được", async () => {
    const [a, b] = ["6A", "6B"].map((name) => rowsOf(name, "TOAN")[0]);
    const first = await agree((confirmed) => replace([[a, staffId("GV04")]], confirmed));
    const asked = await replace([[b, staffId("GV15")]], null, "2027-03-01");
    const question = asked.ok ? "" : asked.fieldErrors!.confirm;
    expect(question).toContain("sẽ CHƯA công bố được");
    expect(question).toContain("- Toán lớp 6A (Lê Minh Đức): 4 tiết");
    expect(question).toContain(`Bản nháp "${first.data.draft!.name}" đã xử lý các tiết này`);
    // Không có bản nháp nào đã xử lý thì không khuyên; vẫn đồng ý được.
    db.delete(timetableVersions).where(eq(timetableVersions.id, first.data.draft!.id)).run();
    const again = await agree((confirmed) =>
      replace([[b, staffId("GV15")]], confirmed, "2027-03-01"),
    );
    expect(again.question).toContain("Phải gỡ hoặc đổi các tiết đó");
    expect(again.question).not.toContain("đã xử lý các tiết này");
  });

  it("bản nháp trước bị bản đã công bố sau nó thay thế thì không khuyên công bố bản nháp đó", async () => {
    const [a, b] = ["6A", "6B"].map((name) => rowsOf(name, "TOAN")[0]);
    await agree((confirmed) => replace([[a, staffId("GV04")]], confirmed));
    const middle = db
      .insert(timetableVersions)
      .values({
        semesterId: semester.id,
        name: "Bản giữa",
        effectiveFrom: "2027-02-15",
        status: "published",
      })
      .returning()
      .get();
    db.insert(timetableSlots)
      .values(slotsOf(published).map((slot) => ({ ...slot, id: undefined, versionId: middle.id })))
      .run();
    const asked = await replace([[b, staffId("GV15")]], null, "2027-03-01");
    const question = asked.ok ? "" : asked.fieldErrors!.confirm;
    expect(question).toContain("- Toán lớp 6A (Lê Minh Đức): 4 tiết");
    expect(question).toContain("Phải gỡ hoặc đổi các tiết đó");
    expect(question).not.toContain("đã xử lý các tiết này");
  });

  it.each([
    ["2027-01-11", "ngày đổi phải sau ngày đó"],
    ["2027-05-23", "nằm trong học kỳ"],
  ])("ngày %s bị từ chối", async (date, text) => {
    expect(message(await replace([[math(), staffId("GV04")]], null, date))).toContain(text);
  });

  it("sau ngày kết thúc của phân công thì từ chối", async () => {
    db.update(teachingAssignments)
      .set({ toDate: "2027-01-20" })
      .where(eq(teachingAssignments.id, math().id))
      .run();
    expect(message(await replace([[math(), staffId("GV04")]]))).toContain("đã kết thúc ngày 20/01/2027");
  });

  it("GV mới đã có phân công liền kề hoặc chồng ngày ở lớp-môn đó thì từ chối", async () => {
    const row = math();
    for (const dates of [{ toDate: "2027-01-24" }, { fromDate: "2027-03-01" }]) {
      const added = db
        .insert(teachingAssignments)
        .values({ ...row, id: undefined, staffId: staffId("GV04"), ...dates })
        .returning()
        .get();
      expect(message(await replace([[row, staffId("GV04")]]))).toContain("liền kề hoặc trùng ngày");
      db.delete(teachingAssignments).where(eq(teachingAssignments.id, added.id)).run();
    }
  });

  it("không trộn hai GV cũ; người khác vừa sửa thì từ chối", async () => {
    const mixed = await replace([
      [math(), staffId("GV05")],
      [rowsOf("9A", "TOAN")[0], staffId("GV05")],
    ]);
    expect(message(mixed)).toContain("cùng một giáo viên");
    const row = math();
    db.update(teachingAssignments)
      .set({ periodsPerWeek: 3 })
      .where(eq(teachingAssignments.id, row.id))
      .run();
    expect(message(await replace([[row, staffId("GV04")]]))).toContain("người khác thay đổi");
  });

  it("chưa có thời khóa biểu thì chỉ đổi phân công", async () => {
    db.delete(timetableSlots).run();
    db.delete(timetableVersions).run();
    const { question, data } = await agree((confirmed) =>
      replace([[math(), staffId("GV04")]], confirmed),
    );
    expect(question).toContain("chỉ đổi phân công");
    expect(data.draft).toBeNull();
    expect(rowsOf("6A", "TOAN")).toHaveLength(2);
  });
});

describe("copyFromFirstSemester", () => {
  const first = () => db.select().from(semesters).where(eq(semesters.number, 1)).get()!;
  const copy = (confirmed: string | null) =>
    actions.copyFromFirstSemester({ semesterId: semester.id, confirmed });

  it("lấy phân công cuối học kỳ 1, bỏ qua ô đã có và GV ngừng, chỉnh tiết theo chương trình", async () => {
    const add = (
      className: string,
      subject: string,
      code: string,
      periodsPerWeek: number,
      dates: { fromDate?: string; toDate?: string } = {},
    ) =>
      db
        .insert(teachingAssignments)
        .values({
          semesterId: first().id,
          classId: classId(className),
          subjectId: subjectId(subject),
          staffId: staffId(code),
          periodsPerWeek,
          ...dates,
        })
        .run();
    add("8A", "CN", "GV13", 1);
    add("8B", "LSDL", "GV08", 2);
    add("8B", "LSDL", "GV09", 1);
    add("9A", "TOAN", "GV03", 4, { toDate: "2026-11-30" });
    add("9A", "TOAN", "GV04", 4, { fromDate: "2026-12-01" });
    add("9B", "TOAN", "GV04", 4);
    add("9B", "TIN", "GV14", 1);
    db.delete(timetableSlots).run();
    db.delete(teachingAssignments)
      .where(
        and(
          eq(teachingAssignments.semesterId, semester.id),
          eq(teachingAssignments.subjectId, subjectId("CN")),
        ),
      )
      .run();
    for (const [name, subject] of [["8B", "LSDL"], ["9A", "TOAN"], ["9B", "TIN"]]) {
      db.delete(teachingAssignments)
        .where(
          and(
            eq(teachingAssignments.semesterId, semester.id),
            eq(teachingAssignments.classId, classId(name)),
            eq(teachingAssignments.subjectId, subjectId(subject)),
          ),
        )
        .run();
    }
    db.update(staff).set({ active: false }).where(eq(staff.code, "GV14")).run();

    // Danh sách đổi giữa lúc hỏi và lúc đồng ý, số lượng giữ nguyên, thì phải hỏi lại.
    const asked = await copy(null);
    const old = asked.ok ? "" : asked.fieldErrors!.confirm;
    expect(old).toContain("- Lớp 9A: Toán - Phạm Thu Hà (4)");
    const changed = and(
      eq(teachingAssignments.semesterId, first().id),
      eq(teachingAssignments.classId, classId("9A")),
      eq(teachingAssignments.staffId, staffId("GV04")),
    );
    db.update(teachingAssignments).set({ staffId: staffId("GV05") }).where(changed).run();
    const count = allRows().length;
    const rejected = await copy(old);
    expect(rejected.ok ? "" : rejected.fieldErrors!.confirm).toContain(
      "- Lớp 9A: Toán - Hoàng Lan Anh (4)",
    );
    expect(allRows()).toHaveLength(count);
    db.update(teachingAssignments)
      .set({ staffId: staffId("GV04") })
      .where(
        and(
          eq(teachingAssignments.semesterId, first().id),
          eq(teachingAssignments.staffId, staffId("GV05")),
        ),
      )
      .run();

    const { question, data } = await agree(copy);
    expect(question).toContain("Chép 4 phân công");
    expect(question).toContain("Bỏ qua 1 phân công vì lớp-môn đã có");
    expect(question).toContain("Bỏ qua 1 phân công vì giáo viên đã ngừng hoạt động");
    expect(data.copied).toBe(4);
    expect(rowsOf("8A", "CN")).toMatchObject([{ periodsPerWeek: 2, fromDate: null, toDate: null }]);
    expect(rowsOf("8B", "LSDL").map((row) => row.periodsPerWeek).sort()).toEqual([1, 2]);
    expect(rowsOf("9A", "TOAN")).toMatchObject([{ staffId: staffId("GV04"), fromDate: null }]);
    expect(rowsOf("9B", "TIN")).toEqual([]);
    expect(message(await copy(null))).toContain("Không có phân công nào để chép");
  });

  it("chỉ chép vào học kỳ 2", async () => {
    const result = await actions.copyFromFirstSemester({ semesterId: first().id, confirmed: null });
    expect(message(result)).toContain("học kỳ 1 sang học kỳ 2");
  });
});
