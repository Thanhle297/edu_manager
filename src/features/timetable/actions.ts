"use server";

import { and, between, eq, inArray, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, type DbExecutor } from "@/db/client";
import {
  semesters,
  staff,
  substitutions,
  timetableSlots,
  timetableVersions,
} from "@/db/schema";
import {
  cellKey,
  cellLabel,
  createDutyChecker,
  createSchedule,
  findMoveConflicts,
  findPlacementConflicts,
  findSwapConflicts,
  formatDate,
  isDateInRange,
  isHoliday,
  listTimetableIssues,
  nameLookup,
  periodLabel,
  staffNameLookup,
  weekdayOf,
  type PlacementConflict,
  type TimetableCell,
  type TimetableIssueCode,
  type TimetableSlot,
} from "@/domain";
import { getDutyContextLoader } from "@/features/boarding-duty/queries";
import { ActionError, runAction, type ActionResult } from "@/lib/action";
import { today } from "@/lib/today";
import { confirmation, countRows, write } from "@/lib/usage";
import { requireAdmin } from "@/server/authz";
import { loadHolidays } from "@/server/holidays";
import { draftDigest, findLesson, SAME_LESSON } from "./change";
import { issueText } from "./issue-text";
import { publishQuestion } from "./publish-question";
import { getSheetLoader, type TimetableSheet } from "./queries";
import { insertDraft } from "./replacement";
import {
  changeSchema,
  createVersionSchema,
  deleteVersionSchema,
  duplicateVersionSchema,
  publishSchema,
  updateVersionSchema,
  versionIdSchema,
  type Lesson,
  type SlotChange,
} from "./schemas";

type Version = typeof timetableVersions.$inferSelect;

const CHANGED = "vừa được người khác thay đổi, hãy xem lại.";

/** Bị từ chối vì dữ liệu khác với những gì trang đang hiện: trang được làm mới kèm thông báo. */
class StaleError extends ActionError {}

function save<T>(run: (tx: DbExecutor) => T): T {
  try {
    return write(getDb(), run);
  } catch (error) {
    if (error instanceof StaleError) revalidatePath("/thoi-khoa-bieu");
    throw error;
  }
}

function findVersion(tx: DbExecutor, id: number): Version {
  const version = tx.select().from(timetableVersions).where(eq(timetableVersions.id, id)).get();
  if (!version) throw new StaleError("Bản thời khóa biểu này không còn tồn tại.");
  return version;
}

/** Mọi thao tác sửa một bản đều đi qua đây, để bản đã công bố không bao giờ bị sửa. */
function findDraft(tx: DbExecutor, id: number): Version {
  const version = findVersion(tx, id);
  if (version.status !== "draft") {
    throw new StaleError("Bản đã công bố chỉ xem được. Hãy nhân bản để sửa.");
  }
  return version;
}

function assertSeenDraft(sheet: TimetableSheet, expected: string): void {
  if (draftDigest(sheet.version, sheet.slots) !== expected) {
    throw new StaleError(`Bản nháp này ${CHANGED}`);
  }
}

function assertInSemester(tx: DbExecutor, semesterId: number, date: string): void {
  const semester = tx.select().from(semesters).where(eq(semesters.id, semesterId)).get();
  if (!semester) throw new ActionError("Học kỳ này không còn tồn tại.");
  if (!isDateInRange(date, semester.startDate, semester.endDate)) {
    const message = `Ngày hiệu lực phải nằm trong học kỳ (${formatDate(semester.startDate)} - ${formatDate(semester.endDate)}).`;
    throw new ActionError(message, { effectiveFrom: message });
  }
}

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

// ---------------------------------------------------------------------------
// Công bố và thu hồi
// ---------------------------------------------------------------------------

/**
 * Chuyển bản nháp thành đã công bố và trả về id của bản. Hai bản công bố cùng ngày hiệu lực thì bản
 * có id lớn hơn được áp dụng (`activeVersion`), nên nếu bản này tạo trước bản cùng ngày thì phải ghi
 * lại thành dòng mới; các tiết giữ nguyên id và chỉ đổi bản.
 */
function markPublished(tx: DbExecutor, version: Version, sameDayIds: readonly number[]): number {
  const { id, semesterId, name, effectiveFrom } = version;
  if (sameDayIds.every((other) => other < id)) {
    tx.update(timetableVersions)
      .set({ status: "published" })
      .where(eq(timetableVersions.id, id))
      .run();
    return id;
  }
  const latest = tx
    .insert(timetableVersions)
    .values({ semesterId, name, effectiveFrom, status: "published" })
    .returning({ id: timetableVersions.id })
    .get();
  tx.update(timetableSlots)
    .set({ versionId: latest.id })
    .where(eq(timetableSlots.versionId, id))
    .run();
  tx.delete(timetableVersions).where(eq(timetableVersions.id, id)).run();
  return latest.id;
}

/** Trả về bản TKB áp dụng cho từng ngày theo trạng thái hiện tại trong transaction. */
function versionOnDates(tx: DbExecutor) {
  const schedule = createSchedule({
    semesters: tx.select().from(semesters).all(),
    versions: tx.select().from(timetableVersions).all(),
    slots: [],
    // Chỉ tra bản áp dụng, việc đó không phụ thuộc ngày nghỉ.
    holidays: [],
  });
  return (date: string) => schedule.versionOn(date)?.id;
}

/**
 * Các lượt dạy thay trong những ngày bản mới áp dụng đang trỏ tới tiết của bản cũ: chuyển sang tiết
 * cùng thứ, buổi, tiết, lớp và GV vắng của bản mới, không có thì xóa. Trả về mô tả để hỏi xác nhận.
 */
function relinkSubstitutions(tx: DbExecutor, sheet: TimetableSheet, versionId: number, to: string) {
  const versionOn = versionOnDates(tx);
  const holidays = loadHolidays(tx);
  const className = nameLookup(sheet.classes, "Lớp");
  // Người dạy thay có thể không có phân công nào trong học kỳ nên đọc tên từ toàn bộ nhân sự.
  const staffName = staffNameLookup(
    tx.select({ id: staff.id, fullName: staff.fullName }).from(staff).all(),
  );
  const affected = tx
    .select({
      id: substitutions.id,
      date: substitutions.date,
      session: substitutions.session,
      period: substitutions.period,
      absentStaffId: substitutions.absentStaffId,
      substituteStaffId: substitutions.substituteStaffId,
      classId: timetableSlots.classId,
    })
    .from(substitutions)
    .innerJoin(timetableSlots, eq(timetableSlots.id, substitutions.slotId))
    .where(
      and(
        between(substitutions.date, sheet.version.effectiveFrom, to),
        ne(timetableSlots.versionId, versionId),
      ),
    )
    .orderBy(substitutions.date, substitutions.session, substitutions.period, substitutions.id)
    .all()
    .filter((item) => versionOn(item.date) === versionId);

  let moved = 0;
  const dropped: string[] = [];
  const clashing: string[] = [];
  for (const item of affected) {
    const { date, session, period, absentStaffId, substituteStaffId, classId } = item;
    const key = cellKey({ weekday: weekdayOf(date), session, period });
    const sameTime = sheet.slots.filter((slot) => cellKey(slot) === key);
    const target = sameTime.find(
      (slot) => slot.classId === classId && slot.staffId === absentStaffId,
    );
    const text = `${formatDate(date)}, ${periodLabel(session, period)}, lớp ${className(classId)}: ${staffName(absentStaffId)} nghỉ, ${staffName(substituteStaffId)} dạy thay`;
    if (!target) {
      tx.delete(substitutions).where(eq(substitutions.id, item.id)).run();
      dropped.push(text);
      continue;
    }
    tx.update(substitutions).set({ slotId: target.id }).where(eq(substitutions.id, item.id)).run();
    moved += 1;
    const own = sameTime.find((slot) => slot.staffId === substituteStaffId);
    // Lượt ghi trước khi trường khai ngày nghỉ được giữ nhưng hôm đó không ai dạy.
    if (own && !isHoliday(date, holidays)) {
      clashing.push(`${text}, nhưng có tiết ở lớp ${className(own.classId)}`);
    }
  }
  return { moved, dropped, clashing };
}

/** Ca trực từ hôm nay trở đi bị trùng giờ dạy trong bản vừa công bố. */
function findUpcomingDutyConflicts(
  tx: DbExecutor,
  loadDuties: Awaited<ReturnType<typeof getDutyContextLoader>>,
  versionId: number,
  effectiveFrom: string,
  to: string,
): string[] {
  const from = effectiveFrom > today() ? effectiveFrom : today();
  const context = loadDuties(tx, from, to);
  const check = createDutyChecker(context);
  const versionOn = versionOnDates(tx);
  return context.duties
    .filter((duty) => duty.status === "planned" && versionOn(duty.date) === versionId)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .flatMap((duty) =>
      check(duty)
        .filter((conflict) => conflict.code === "teaching")
        .map((conflict) => `${formatDate(duty.date)}: ${conflict.message}`),
    );
}

/**
 * Công bố một bản nháp. Mọi thay đổi được làm thử trong transaction để tính đúng hệ quả; người dùng
 * chưa đồng ý với đúng câu hỏi đó thì ném `confirmation` và transaction hoàn tác toàn bộ.
 */
export async function publishVersion(input: unknown): Promise<ActionResult<{ id: number }>> {
  return runAction(async () => {
    await requireAdmin();
    const { id, expected, confirmed } = publishSchema.parse(input);
    const load = await getSheetLoader();
    const loadDuties = await getDutyContextLoader();
    return save((tx) => {
      const version = findDraft(tx, id);
      const sheet = load(tx, version);
      assertSeenDraft(sheet, expected);
      const { semesterId, name, effectiveFrom } = version;
      assertInSemester(tx, semesterId, effectiveFrom);
      const { endDate } = tx.select().from(semesters).where(eq(semesters.id, semesterId)).get()!;

      const issues = listTimetableIssues(sheet);
      const errors = issues.filter((issue) => issue.severity === "error");
      if (errors.length > 0) {
        throw new ActionError(
          [
            "Phải sửa các lỗi sau rồi mới công bố được:",
            ...errors.map((issue) => `- ${issueText(issue, sheet)}`),
          ].join("\n"),
        );
      }

      const sameDay = tx
        .select({ id: timetableVersions.id, name: timetableVersions.name })
        .from(timetableVersions)
        .where(
          and(
            eq(timetableVersions.semesterId, semesterId),
            eq(timetableVersions.status, "published"),
            eq(timetableVersions.effectiveFrom, effectiveFrom),
          ),
        )
        .all();
      const publishedId = markPublished(tx, version, sameDay.map((other) => other.id));
      const relinked = relinkSubstitutions(tx, sheet, publishedId, endDate);

      const textOf = (code: TimetableIssueCode) =>
        issues.filter((issue) => issue.code === code).map((issue) => issueText(issue, sheet));
      const question = publishQuestion({
        name,
        effectiveFrom,
        today: today(),
        unplaced: textOf("under_assigned"),
        ending: textOf("assignment_ending"),
        replaced: sameDay.map((other) => other.name),
        movedSubstitutions: relinked.moved,
        droppedSubstitutions: relinked.dropped,
        clashingSubstitutions: relinked.clashing,
        dutyConflicts: findUpcomingDutyConflicts(tx, loadDuties, publishedId, effectiveFrom, endDate),
      });
      if (confirmed !== question) throw confirmation(question);
      return { id: publishedId };
    });
  });
}

/** Đưa bản đã công bố về nháp, chỉ khi chưa áp dụng ngày nào và chưa có dạy thay. */
export async function withdrawVersion(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id } = versionIdSchema.parse(input);
    save((tx) => {
      const version = findVersion(tx, id);
      if (version.status !== "published") throw new StaleError("Bản này đang là bản nháp.");
      if (version.effectiveFrom <= today()) {
        throw new ActionError("Bản này đã đến ngày hiệu lực nên không thu hồi được.");
      }
      const ownSlots = tx
        .select({ id: timetableSlots.id })
        .from(timetableSlots)
        .where(eq(timetableSlots.versionId, id));
      if (countRows(tx, substitutions, inArray(substitutions.slotId, ownSlots)) > 0) {
        throw new ActionError("Bản này đã có lượt dạy thay nên không thu hồi được.");
      }
      tx.update(timetableVersions)
        .set({ status: "draft" })
        .where(eq(timetableVersions.id, id))
        .run();
    });
    return undefined;
  });
}
