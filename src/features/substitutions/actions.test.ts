/** Chạy Server Action trên một file SQLite tạm; chỉ thay phần phiên đăng nhập và bộ nhớ đệm của Next. */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { weekdayOf } from "@/domain";
import { ForbiddenError, requireAdmin } from "@/server/authz";
import * as actions from "./actions";
import { getMonthlySummary } from "./queries";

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

// GV03 dạy Toán: thứ Năm sáng tiết 2-5, chiều 1-2; thứ Sáu sáng tiết 1-4. Hôm nay là thứ Tư 13/01/2027.
const [THU, FRI] = ["2027-01-14", "2027-01-15"];

let test: TestDb;
let db: Db;

beforeEach(() => {
  process.env.E2E_TODAY = "2027-01-13";
  test = createTestDb({ seed: true });
  db = test.db;
  state.db = db;
});
afterEach(() => {
  delete process.env.E2E_TODAY;
  vi.mocked(requireAdmin).mockReset();
  test.cleanup();
});

const idOf = (code: string) => db.select().from(staff).where(eq(staff.code, code)).get()!.id;
const records = () => db.select().from(substitutions).orderBy(substitutions.id).all();

function addLeave(fromDate: string, toDate: string) {
  return db
    .insert(leaves)
    .values({ staffId: idOf("GV03"), fromDate, toDate, reason: "Bí mật" })
    .returning()
    .get();
}

function substitute(date: string, period: number, by: string) {
  const slot = db
    .select()
    .from(timetableSlots)
    .where(
      and(
        eq(timetableSlots.staffId, idOf("GV03")),
        eq(timetableSlots.weekday, weekdayOf(date)),
        eq(timetableSlots.session, "S"),
        eq(timetableSlots.period, period),
      ),
    )
    .get()!;
  return db
    .insert(substitutions)
    .values({
      date,
      slotId: slot.id,
      session: "S",
      period,
      absentStaffId: slot.staffId,
      substituteStaffId: idOf(by),
    })
    .returning()
    .get();
}

function addHoliday(date: string) {
  const { id: schoolYearId } = db.select().from(schoolYears).get()!;
  return db
    .insert(schoolHolidays)
    .values({ schoolYearId, name: "Hội thao", fromDate: date, toDate: date })
    .returning()
    .get();
}

type Leave = ReturnType<typeof addLeave>;
const seen = ({ staffId, fromDate, toDate, session, reason }: Leave) => ({
  staffId,
  fromDate,
  toDate,
  session,
  reason,
});
const remove = (leave: Leave, agreed?: string) =>
  actions.deleteLeave({ id: leave.id, expected: seen(leave), agreed });
const edit = (leave: Leave, values: Partial<Leave>, agreed?: string) =>
  actions.saveLeave({ ...seen({ ...leave, ...values }), id: leave.id, expected: seen(leave), agreed });

/** Câu hỏi lại và mã phải gửi kèm khi đồng ý. */
function asked(result: Awaited<ReturnType<typeof remove>>) {
  if (result.ok || !result.fieldErrors?.confirm) {
    throw new Error(`đáng lẽ phải hỏi lại: ${JSON.stringify(result)}`);
  }
  return { question: result.fieldErrors.confirm, token: result.fieldErrors.token };
}

describe("đơn nghỉ có lượt dạy thay rơi vào ngày trường nghỉ", () => {
  it("xóa đơn: nêu số lượt đó và nói được giữ, không tính; đồng ý thì giữ nguyên", async () => {
    const leave = addLeave(THU, FRI);
    const hidden = [substitute(THU, 2, "GV04"), substitute(THU, 3, "GV15")];
    substitute(FRI, 1, "GV14");
    addHoliday(THU);
    const { question, token } = asked(await remove(leave));
    expect(question).toContain("Sẽ xóa 1 lượt dạy thay không còn thuộc đơn nghỉ: Thứ Sáu 15/01/2027");
    expect(question).toContain("Giữ lại 2 lượt dạy thay rơi vào ngày trường nghỉ");
    expect(question).toContain("các lượt này không tính");
    expect(question).toContain("Thứ Năm 14/01/2027, tiết 2 buổi sáng, lớp 7A (Phạm Thu Hà dạy thay");
    expect(records()).toHaveLength(3);
    expect(await remove(leave, token)).toMatchObject({ ok: true });
    expect(records()).toEqual(hidden);
    expect(db.select().from(leaves).all()).toEqual([]);
  });

  it("sửa đơn: chỉ hỏi khi lượt đó không còn được phủ", async () => {
    const leave = addLeave(THU, FRI);
    const hidden = substitute(THU, 2, "GV04");
    addHoliday(THU);
    expect(await edit(leave, { reason: "Khác" })).toMatchObject({ ok: true });
    const current = { ...leave, reason: "Khác" };
    const { question, token } = asked(await edit(current, { fromDate: FRI }));
    expect(question).toMatch(/^Giữ lại 1 lượt dạy thay rơi vào ngày trường nghỉ/);
    expect(question).not.toContain("Sẽ xóa");
    expect(await edit(current, { fromDate: FRI }, token)).toMatchObject({ ok: true });
    expect(records()).toEqual([hidden]);
  });

  it("ngày nghỉ vừa được thêm hoặc bỏ trong lúc hỏi thì phải hỏi lại, không xóa nhầm", async () => {
    const leave = addLeave(THU, THU);
    const record = substitute(THU, 2, "GV04");
    const holiday = addHoliday(THU);
    const { token } = asked(await remove(leave));
    db.delete(schoolHolidays).where(eq(schoolHolidays.id, holiday.id)).run();
    const again = asked(await remove(leave, token));
    expect(again.question).toMatch(/^Sẽ xóa 1 lượt dạy thay/);
    expect(records()).toEqual([record]);
    addHoliday(THU);
    expect(asked(await remove(leave, again.token)).question).toMatch(/^Giữ lại 1 lượt/);
    expect(records()).toEqual([record]);
  });

  it("lượt của ngày thường vẫn hỏi như cũ, không nhắc tới ngày nghỉ", async () => {
    const leave = addLeave(THU, FRI);
    substitute(THU, 2, "GV04");
    addHoliday(FRI);
    const { question } = asked(await remove(leave));
    expect(question).toMatch(/^Sẽ xóa 1 lượt dạy thay/);
    expect(question).not.toContain("trường nghỉ");
  });

  /**
   * Giới hạn đã biết: dữ liệu không ghi lại lúc xóa đơn hay từng có ngày nghỉ, nên khi bỏ ngày nghỉ sau
   * khi ngày đó đã qua, lượt này giống hệt lượt đã dạy xong rồi đơn mới bị xóa và vẫn vào cột đã dạy.
   * Trang vẫn nêu ngày đó có lượt không còn đơn nghỉ để người dùng xem lại.
   */
  it("bỏ ngày nghỉ khi ngày đã qua: lượt được nêu là không còn đơn nghỉ", async () => {
    const leave = addLeave(THU, THU);
    substitute(THU, 2, "GV04");
    const holiday = addHoliday(THU);
    await remove(leave, asked(await remove(leave)).token);
    process.env.E2E_TODAY = "2027-01-20";
    expect((await getMonthlySummary("2027-01")).total.assigned).toBe(0);
    db.delete(schoolHolidays).where(eq(schoolHolidays.id, holiday.id)).run();
    const { total, withoutLeave } = await getMonthlySummary("2027-01");
    expect(total).toMatchObject({ assigned: 1, taught: 1, review: 0 });
    expect(withoutLeave).toEqual([{ date: THU, count: 1 }]);
  });
});

it("GV bị từ chối ở mọi action", async () => {
  vi.mocked(requireAdmin).mockRejectedValue(new ForbiddenError("Cấm."));
  for (const action of Object.values(actions)) {
    expect(await action({})).toEqual({ ok: false, message: "Cấm." });
  }
});
