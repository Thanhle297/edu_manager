"use server";

import { eq, inArray } from "drizzle-orm";
import type { DbExecutor } from "@/db/client";
import { substitutions, timetableSlots, timetableVersions } from "@/db/schema";
import {
  cellKey,
  cellLabel,
  findMoveConflicts,
  findPlacementConflicts,
  findSwapConflicts,
  type PlacementConflict,
  type TimetableCell,
  type TimetableSlot,
} from "@/domain";
import { ActionError, runAction, type ActionResult } from "@/lib/action";
import { countRows } from "@/lib/usage";
import { requireAdmin } from "@/server/authz";
import { findLesson, SAME_LESSON } from "./change";
import { getSheetLoader, type TimetableSheet } from "./queries";
import { insertDraft } from "./replacement";
import {
  changeSchema,
  createVersionSchema,
  deleteVersionSchema,
  duplicateVersionSchema,
  updateVersionSchema,
  type Lesson,
  type SlotChange,
} from "./schemas";
import {
  assertInSemester,
  assertSeenDraft,
  CHANGED,
  findDraft,
  findVersion,
  save,
  StaleError,
} from "./version-access";

// ---------------------------------------------------------------------------
// Xếp từng tiết
// ---------------------------------------------------------------------------

/** Tiết mà người dùng đang thấy; không còn ở đó thì từ chối. */
function seenSlot(sheet: TimetableSheet, lesson: Lesson): TimetableSlot {
  const slot = findLesson(sheet.slots, lesson);
  if (!slot) throw new StaleError(`${cellLabel(lesson.cell)}: ô này ${CHANGED}`);
  return slot;
}

/** Ô đích mà người dùng đang thấy trống; đã có tiết khác của lớp thì từ chối. */
function assertSeenEmpty(sheet: TimetableSheet, assignmentId: number, cell: TimetableCell): void {
  if (!sheet.periods.some((time) => time.session === cell.session && time.period === cell.period)) {
    throw new ActionError("Tiết này chưa có trong khung giờ của trường.");
  }
  const classId = sheet.assignments.find((item) => item.id === assignmentId)?.classId;
  if (sheet.slots.some((slot) => slot.classId === classId && cellKey(slot) === cellKey(cell))) {
    throw new StaleError(`${cellLabel(cell)}: ô này ${CHANGED}`);
  }
}

function assertNoConflicts(conflicts: readonly PlacementConflict[]): void {
  if (conflicts.length > 0) {
    throw new StaleError(conflicts.map((conflict) => conflict.message).join("; "));
  }
}

const isSlot = (id: number) => eq(timetableSlots.id, id);

function applySlotChange(tx: DbExecutor, sheet: TimetableSheet, change: SlotChange): void {
  if (change.kind === "place") {
    const { assignmentId, cell } = change.lesson;
    assertSeenEmpty(sheet, assignmentId, cell);
    assertNoConflicts(findPlacementConflicts(sheet, { assignmentId, ...cell }));
    // Đã qua bước kiểm tra nên chắc chắn có phân công này.
    const { classId, staffId } = sheet.assignments.find((item) => item.id === assignmentId)!;
    tx.insert(timetableSlots)
      .values({ versionId: sheet.version.id, assignmentId, classId, staffId, ...cell })
      .run();
    return;
  }

  const touched =
    change.kind === "swap"
      ? [seenSlot(sheet, change.first), seenSlot(sheet, change.second)]
      : [seenSlot(sheet, change.lesson)];
  const ids = touched.map((slot) => slot.id);
  if (countRows(tx, substitutions, inArray(substitutions.slotId, ids)) > 0) {
    throw new ActionError("Tiết này đã có người dạy thay nên không sửa được.");
  }

  if (change.kind === "remove") {
    tx.delete(timetableSlots).where(isSlot(ids[0])).run();
  } else if (change.kind === "move") {
    assertSeenEmpty(sheet, change.lesson.assignmentId, change.to);
    assertNoConflicts(findMoveConflicts(sheet, ids[0], change.to));
    tx.update(timetableSlots).set(change.to).where(isSlot(ids[0])).run();
  } else {
    const [first, second] = touched;
    if (first.assignmentId === second.assignmentId || cellKey(first) === cellKey(second)) {
      throw new ActionError(`${SAME_LESSON}.`);
    }
    assertNoConflicts(findSwapConflicts(sheet, first.id, second.id));
    // SQLite xét ràng buộc duy nhất sau từng dòng. Đổi nội dung của hai ô thay vì đổi vị trí của hai
    // tiết thì sau mỗi câu lệnh từng ô đều đã hợp lệ, không cần chỗ đỗ tạm.
    const contentOf = ({ assignmentId, classId, staffId }: TimetableSlot) => ({
      assignmentId,
      classId,
      staffId,
    });
    tx.update(timetableSlots).set(contentOf(second)).where(isSlot(first.id)).run();
    tx.update(timetableSlots).set(contentOf(first)).where(isSlot(second.id)).run();
  }
}

/** Xếp, gỡ, chuyển hoặc đổi chỗ tiết trong một bản nháp. */
export async function changeTimetable(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { versionId, change } = changeSchema.parse(input);
    const load = await getSheetLoader();
    // Xếp thêm thì đọc cả phân công đó khi nó đã hết hiệu lực, để nêu đúng lý do từ chối.
    const placing = change.kind === "place" ? [change.lesson.assignmentId] : [];
    save((tx) => applySlotChange(tx, load(tx, findDraft(tx, versionId), placing), change));
    return undefined;
  });
}

// ---------------------------------------------------------------------------
// Quản lý bản
// ---------------------------------------------------------------------------

export async function createVersion(input: unknown): Promise<ActionResult<{ id: number }>> {
  return runAction(async () => {
    await requireAdmin();
    const values = createVersionSchema.parse(input);
    return save((tx) => {
      assertInSemester(tx, values.semesterId, values.effectiveFrom);
      return tx
        .insert(timetableVersions)
        .values(values)
        .returning({ id: timetableVersions.id })
        .get();
    });
  });
}

/** Chép một bản bất kỳ, kể cả bản đã công bố, thành bản nháp mới. */
export async function duplicateVersion(input: unknown): Promise<ActionResult<{ id: number }>> {
  return runAction(async () => {
    await requireAdmin();
    const { sourceId, name, effectiveFrom } = duplicateVersionSchema.parse(input);
    return save((tx) => {
      const { semesterId } = findVersion(tx, sourceId);
      assertInSemester(tx, semesterId, effectiveFrom);
      const slots = tx
        .select()
        .from(timetableSlots)
        .where(eq(timetableSlots.versionId, sourceId))
        .all();
      const { id } = insertDraft(tx, { semesterId, name, effectiveFrom }, slots);
      return { id };
    });
  });
}

export async function updateVersion(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id, name, effectiveFrom, expected } = updateVersionSchema.parse(input);
    save((tx) => {
      const version = findDraft(tx, id);
      if (version.name !== expected.name || version.effectiveFrom !== expected.effectiveFrom) {
        throw new StaleError(`Tên hoặc ngày hiệu lực ${CHANGED}`);
      }
      assertInSemester(tx, version.semesterId, effectiveFrom);
      tx.update(timetableVersions)
        .set({ name, effectiveFrom })
        .where(eq(timetableVersions.id, id))
        .run();
    });
    return undefined;
  });
}

export async function deleteVersion(input: unknown): Promise<ActionResult> {
  return runAction(
    async () => {
      await requireAdmin();
      const { id, expected } = deleteVersionSchema.parse(input);
      const load = await getSheetLoader();
      save((tx) => {
        assertSeenDraft(load(tx, findDraft(tx, id)), expected);
        // Các tiết của bản xóa theo (ON DELETE CASCADE).
        tx.delete(timetableVersions).where(eq(timetableVersions.id, id)).run();
      });
      return undefined;
    },
    { foreignKey: "Bản này đã có lượt dạy thay nên không xóa được." },
  );
}
