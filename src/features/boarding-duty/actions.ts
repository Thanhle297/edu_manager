"use server";

import { and, eq, ne, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, type DbExecutor } from "@/db/client";
import {
  boardingDuties,
  boardingEnrollments,
  boardingLocations,
  boardingShifts,
  staff,
} from "@/db/schema";
import {
  addDays,
  compareVietnameseNames,
  copyWeek,
  createDutyChecker,
  findDutyConflicts,
  formatDate,
  holidayOn,
  weekStart,
  type DutyContext,
  type DutyStatus,
} from "@/domain";
import { ActionError, runAction, type ActionResult } from "@/lib/action";
import { today } from "@/lib/today";
import { requireAdmin } from "@/server/authz";
import { loadHolidays } from "@/server/holidays";
import { getDutyContextLoader } from "./queries";
import {
  addDutySchema,
  cellSchema,
  dayStatusSchema,
  dutyStatusSchema,
  idSchema,
  locationSchema,
  removeDutySchema,
  shiftSchema,
  weekSchema,
} from "./schemas";

function refresh() {
  for (const page of ["truc", "cong-truc", "cau-hinh"]) revalidatePath(`/ban-tru/${page}`);
}

/** Giao diện đang hiển thị dữ liệu cũ. */
class StaleError extends ActionError {
  constructor() {
    super("Lượt này vừa được người khác cập nhật, hãy xem lại");
  }
}

/** Kiểm tra rồi ghi trong một transaction `immediate`. */
function write<T>(run: (tx: DbExecutor) => T): T {
  try {
    const result = getDb().transaction(run, { behavior: "immediate" });
    refresh();
    return result;
  } catch (error) {
    // Làm mới để người dùng thấy dữ liệu hiện tại.
    if (error instanceof StaleError) refresh();
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Cấu hình
// ---------------------------------------------------------------------------

const locationInUse = (db: DbExecutor, id: number) => ({
  duty: db
    .select({ id: boardingDuties.id })
    .from(boardingDuties)
    .where(eq(boardingDuties.locationId, id))
    .get(),
  enrollment: db
    .select({ id: boardingEnrollments.id })
    .from(boardingEnrollments)
    .where(
      or(eq(boardingEnrollments.mealLocationId, id), eq(boardingEnrollments.sleepLocationId, id)),
    )
    .get(),
});

const shiftInUse = (db: DbExecutor, id: number) =>
  db
    .select({ id: boardingDuties.id })
    .from(boardingDuties)
    .where(eq(boardingDuties.shiftId, id))
    .get() !== undefined;

export async function saveLocation(input: unknown): Promise<ActionResult> {
  return runAction(
    async () => {
      await requireAdmin();
      const { id, ...values } = locationSchema.parse(input);
      write((tx) => {
        if (id === null) {
          tx.insert(boardingLocations).values(values).run();
          return;
        }
        const current = tx
          .select()
          .from(boardingLocations)
          .where(eq(boardingLocations.id, id))
          .get();
        if (!current) throw new ActionError("Phòng này không còn tồn tại.");
        if (current.kind !== values.kind) {
          const used = locationInUse(tx, id);
          if (used.duty || used.enrollment) {
            const message = used.duty
              ? "Phòng đã có lượt trực nên không đổi loại được."
              : "Phòng đang có học sinh đăng ký nên không đổi loại được.";
            throw new ActionError(message, { kind: message });
          }
        }
        tx.update(boardingLocations).set(values).where(eq(boardingLocations.id, id)).run();
      });
      return undefined;
    },
    { unique: "Đã có phòng trùng tên." },
  );
}

export async function deleteLocation(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id } = idSchema.parse(input);
    write((tx) => {
      const used = locationInUse(tx, id);
      if (used.duty) throw new ActionError("Không xóa được: phòng đã có lượt trực.");
      if (used.enrollment) {
        throw new ActionError("Không xóa được: phòng đang có học sinh đăng ký bán trú.");
      }
      tx.delete(boardingLocations).where(eq(boardingLocations.id, id)).run();
    });
    return undefined;
  });
}

export async function saveShift(input: unknown): Promise<ActionResult> {
  return runAction(
    async () => {
      await requireAdmin();
      const { id, ...values } = shiftSchema.parse(input);
      write((tx) => {
        if (id === null) {
          tx.insert(boardingShifts).values(values).run();
          return;
        }
        const current = tx.select().from(boardingShifts).where(eq(boardingShifts.id, id)).get();
        if (!current) throw new ActionError("Loại ca này không còn tồn tại.");
        if (current.kind !== values.kind && shiftInUse(tx, id)) {
          const message = "Loại ca đã có lượt trực nên không đổi loại được.";
          throw new ActionError(message, { kind: message });
        }
        // Chỉ đổi đơn giá hiện hành; lượt đã xác nhận giữ `rate_vnd_snapshot`.
        tx.update(boardingShifts).set(values).where(eq(boardingShifts.id, id)).run();
      });
      return undefined;
    },
    { unique: "Đã có loại ca trùng tên." },
  );
}

export async function deleteShift(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id } = idSchema.parse(input);
    write((tx) => {
      if (shiftInUse(tx, id)) throw new ActionError("Không xóa được: loại ca đã có lượt trực.");
      tx.delete(boardingShifts).where(eq(boardingShifts.id, id)).run();
    });
    return undefined;
  });
}

// ---------------------------------------------------------------------------
// Xếp người trực
// ---------------------------------------------------------------------------

/** DB không tự chặn ca ăn gán vào phòng ngủ, nên phải kiểm tra ở đây. */
function assertSameKind(db: DbExecutor, shiftId: number, locationId: number) {
  const shift = db.select().from(boardingShifts).where(eq(boardingShifts.id, shiftId)).get();
  const location = db
    .select()
    .from(boardingLocations)
    .where(eq(boardingLocations.id, locationId))
    .get();
  if (!shift || !location) throw new ActionError("Ca trực hoặc phòng không còn tồn tại.");
  if (shift.kind !== location.kind) {
    throw new ActionError(`Ca "${shift.name}" và phòng "${location.name}" không cùng loại.`);
  }
}

export interface Candidate {
  staffId: number;
  code: string;
  fullName: string;
  kind: "teacher" | "boarding";
  /** Rỗng là chọn được. */
  reasons: string[];
}

export async function listCandidates(input: unknown): Promise<ActionResult<Candidate[]>> {
  return runAction(async () => {
    await requireAdmin();
    const { date, shiftId, locationId } = cellSchema.parse(input);
    assertSameKind(getDb(), shiftId, locationId);
    const load = await getDutyContextLoader();
    const check = createDutyChecker(load(getDb(), date, date));
    return getDb()
      .select({ staffId: staff.id, code: staff.code, fullName: staff.fullName, kind: staff.kind })
      .from(staff)
      .where(eq(staff.active, true))
      .all()
      .sort((a, b) => compareVietnameseNames(a.fullName, b.fullName) || a.staffId - b.staffId)
      .map((person) => ({
        ...person,
        reasons: check({ date, shiftId, staffId: person.staffId }).map((item) => item.message),
      }));
  });
}

export async function addDuty(input: unknown): Promise<ActionResult> {
  return runAction(
    async () => {
      await requireAdmin();
      const values = addDutySchema.parse(input);
      const load = await getDutyContextLoader();
      write((tx) => {
        assertSameKind(tx, values.shiftId, values.locationId);
        const conflicts = findDutyConflicts(values, load(tx, values.date, values.date));
        if (conflicts.length > 0) {
          throw new ActionError(conflicts.map((item) => item.message).join("; "));
        }
        tx.insert(boardingDuties).values(values).run();
      });
      return undefined;
    },
    { unique: "Người này đã có trong ca." },
  );
}

export async function removeDuty(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id, expected } = removeDutySchema.parse(input);
    write((tx) => {
      const duty = tx.select().from(boardingDuties).where(eq(boardingDuties.id, id)).get();
      if (duty?.status !== expected) throw new StaleError();
      if (duty.status === "done") {
        throw new ActionError("Lượt đã xác nhận trực. Hãy bỏ xác nhận trước khi xóa.");
      }
      tx.delete(boardingDuties)
        .where(and(eq(boardingDuties.id, id), ne(boardingDuties.status, "done")))
        .run();
    });
    return undefined;
  });
}

// ---------------------------------------------------------------------------
// Xác nhận
// ---------------------------------------------------------------------------

type DutyRow = typeof boardingDuties.$inferSelect;

function assertNotFuture(date: string, status: DutyStatus) {
  if (status === "done" && date > today()) {
    throw new ActionError(`Ngày ${formatDate(date)} chưa tới nên chưa xác nhận đã trực được.`);
  }
}

function assertNotHoliday(db: DbExecutor, date: string, status: DutyStatus) {
  // Ngày nghỉ chỉ được bỏ xác nhận (về `planned`).
  const holiday = status === "planned" ? null : holidayOn(date, loadHolidays(db));
  if (holiday) {
    throw new ActionError(
      `Ngày ${formatDate(date)} trường nghỉ (${holiday.name}) nên không xác nhận đã trực hay vắng được.`,
    );
  }
}

/**
 * Đổi trạng thái một lượt. Đơn giá chỉ chép lúc chuyển thành `done`; xác nhận lại lượt đã `done`
 * giữ nguyên giá cũ. Trả về lý do nếu không đổi được.
 */
function changeStatus(
  tx: DbExecutor,
  context: () => DutyContext,
  duty: DutyRow,
  status: DutyStatus,
): string | null {
  if (duty.status === status) return null;
  // Khôi phục lượt vắng là xếp lại người đó, nên xét đủ xung đột như khi thêm mới. Riêng việc
  // sửa thành đã trực (ngày đã qua) thì nhận cả người nay đã ngừng hoạt động.
  if (duty.status === "absent") {
    const conflicts = findDutyConflicts(duty, context()).filter(
      (item) => !(status === "done" && item.code === "inactive"),
    );
    if (conflicts.length > 0) return conflicts.map((item) => item.message).join("; ");
  }
  let rateVndSnapshot: number | null = null;
  if (status === "done") {
    const rate = tx
      .select({ rateVnd: boardingShifts.rateVnd })
      .from(boardingShifts)
      .where(eq(boardingShifts.id, duty.shiftId))
      .get();
    if (!rate) return "Loại ca của lượt trực không còn tồn tại.";
    rateVndSnapshot = rate.rateVnd;
  }
  tx.update(boardingDuties)
    .set({ status, rateVndSnapshot })
    .where(eq(boardingDuties.id, duty.id))
    .run();
  return null;
}

export async function setDutyStatus(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { dutyId, status, expected } = dutyStatusSchema.parse(input);
    const load = await getDutyContextLoader();
    write((tx) => {
      const duty = tx.select().from(boardingDuties).where(eq(boardingDuties.id, dutyId)).get();
      if (duty?.status !== expected) throw new StaleError();
      assertNotFuture(duty.date, status);
      assertNotHoliday(tx, duty.date, status);
      const problem = changeStatus(tx, () => load(tx, duty.date, duty.date), duty, status);
      if (problem) throw new ActionError(problem);
    });
    return undefined;
  });
}

/**
 * Xác nhận cả ngày chỉ đụng tới lượt chưa xác nhận, không ghi đè người đã đánh dấu riêng. Bỏ xác
 * nhận cả ngày (`planned`) thì áp dụng cho mọi lượt.
 */
export async function setDayStatus(
  input: unknown,
): Promise<ActionResult<{ changed: number; skipped: string[] }>> {
  return runAction(async () => {
    await requireAdmin();
    const { date, status, expected } = dayStatusSchema.parse(input);
    assertNotFuture(date, status);
    const load = await getDutyContextLoader();
    return write((tx) => {
      assertNotHoliday(tx, date, status);
      const duties = tx.select().from(boardingDuties).where(eq(boardingDuties.date, date)).all();
      const seen = new Map(expected.map((duty) => [duty.id, duty.status]));
      if (duties.length !== seen.size || duties.some((duty) => seen.get(duty.id) !== duty.status)) {
        throw new StaleError();
      }
      let context = load(tx, date, date);
      const targets = duties.filter((duty) =>
        status === "planned" ? duty.status !== "planned" : duty.status === "planned",
      );
      const skipped: string[] = [];
      let changed = 0;
      for (const duty of targets) {
        const problem = changeStatus(tx, () => context, duty, status);
        if (problem) {
          skipped.push(problem);
          continue;
        }
        changed += 1;
        // Lượt sau phải xét theo trạng thái vừa ghi.
        context = {
          ...context,
          duties: context.duties.map((item) => (item.id === duty.id ? { ...item, status } : item)),
        };
      }
      return { changed, skipped };
    });
  });
}

// ---------------------------------------------------------------------------
// Chép tuần trước
// ---------------------------------------------------------------------------

export interface CopyPreview {
  created: number;
  skipped: { key: number; date: string; label: string; reasons: string[] }[];
}

type Loader = Awaited<ReturnType<typeof getDutyContextLoader>>;

/** Chép tuần liền trước sang tuần chứa `week`. Chưa ghi gì. */
function planCopy(db: DbExecutor, load: Loader, week: string) {
  const target = weekStart(week);
  const source = addDays(target, -7);
  const context = load(db, source, addDays(target, 6));
  const { created, skipped } = copyWeek(context, source, target);
  const people = new Map(context.staff.map((person) => [person.id, person.fullName]));
  const shifts = new Map(context.shifts.map((shift) => [shift.id, shift.name]));
  const rooms = new Map(
    db
      .select()
      .from(boardingLocations)
      .all()
      .map((room) => [room.id, room.name]),
  );
  const preview: CopyPreview = {
    created: created.length,
    skipped: skipped.map(({ source: duty, date, conflicts }) => ({
      key: duty.id,
      date,
      label: `${people.get(duty.staffId)} - ${shifts.get(duty.shiftId)}, ${rooms.get(duty.locationId)}`,
      reasons: conflicts.map((item) => item.message),
    })),
  };
  return { created, preview };
}

export async function previewCopyWeek(input: unknown): Promise<ActionResult<CopyPreview>> {
  return runAction(async () => {
    await requireAdmin();
    const { week } = weekSchema.parse(input);
    const load = await getDutyContextLoader();
    return planCopy(getDb(), load, week).preview;
  });
}

export async function applyCopyWeek(input: unknown): Promise<ActionResult<CopyPreview>> {
  return runAction(async () => {
    await requireAdmin();
    const { week } = weekSchema.parse(input);
    const load = await getDutyContextLoader();
    return write((tx) => {
      const { created, preview } = planCopy(tx, load, week);
      const kindById = (rows: { id: number; kind: string }[]) =>
        new Map(rows.map((row) => [row.id, row.kind]));
      const shiftKinds = kindById(tx.select().from(boardingShifts).all());
      const roomKinds = kindById(tx.select().from(boardingLocations).all());
      if (created.some((duty) => shiftKinds.get(duty.shiftId) !== roomKinds.get(duty.locationId))) {
        throw new ActionError("Tuần trước có lượt trực mà ca và phòng không cùng loại.");
      }
      if (created.length > 0) tx.insert(boardingDuties).values(created).run();
      return preview;
    });
  });
}
