"use server";

import { and, count, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { getDb, type DbExecutor } from "@/db/client";
import {
  classes,
  curriculum,
  semesters,
  staff,
  subjects,
  substitutions,
  teachingAssignments,
  timetableSlots,
  timetableVersions,
} from "@/db/schema";
import {
  activeVersion,
  addDays,
  appliedDates,
  cellKey,
  cellLabel,
  compareCells,
  formatDate,
  formatPeriods,
  isDateInRange,
  nameLookup,
  staffNameLookup,
  sumPeriods,
} from "@/domain";
import { getSheetLoader } from "@/features/timetable/queries";
import {
  createReplacementDraft,
  timetableImpact,
  type ReplacementPair,
} from "@/features/timetable/replacement";
import { ActionError, runAction, type ActionResult } from "@/lib/action";
import { today } from "@/lib/today";
import { confirmation, write } from "@/lib/usage";
import { requireAdmin } from "@/server/authz";
import { cellDigest, rangeLabel, type AssignmentRow } from "./board";
import {
  copyQuestion,
  deleteQuestion,
  editQuestion,
  replaceQuestion,
  skippedLines,
  versionLine,
  type SlotCount,
} from "./questions";
import {
  dateErrors,
  findOverlap,
  leavesUncovered,
  overlapMessage,
  planCopy,
  planHandover,
  replacementDateProblem,
  type CopyPlan,
} from "./rules";
import { copySchema, createSchema, deleteSchema, replaceSchema, updateSchema } from "./schemas";

type Semester = typeof semesters.$inferSelect;
type Assignment = typeof teachingAssignments.$inferSelect;

const CHANGED = "Phân công này vừa được người khác thay đổi, hãy xem lại.";

/** Bị từ chối vì dữ liệu khác với những gì trang đang hiện: trang được làm mới kèm thông báo. */
class StaleError extends ActionError {}

function save<T>(run: (tx: DbExecutor) => T): T {
  try {
    return write(getDb(), run);
  } catch (error) {
    if (error instanceof StaleError) revalidatePath("/phan-cong");
    throw error;
  }
}

function findSemester(tx: DbExecutor, id: number): Semester {
  const semester = tx.select().from(semesters).where(eq(semesters.id, id)).get();
  if (!semester) throw new StaleError("Học kỳ này không còn tồn tại.");
  return semester;
}

const assignmentsOf = (tx: DbExecutor, semesterId: number): Assignment[] =>
  tx.select().from(teachingAssignments).where(eq(teachingAssignments.semesterId, semesterId)).all();

/** Phân công đúng như trang đang hiện; đã bị sửa hoặc xóa thì từ chối. */
function findSeen(
  tx: DbExecutor,
  id: number,
  seen: Pick<AssignmentRow, "staffId" | "periodsPerWeek" | "fromDate" | "toDate">,
): Assignment {
  const row = tx.select().from(teachingAssignments).where(eq(teachingAssignments.id, id)).get();
  if (
    !row ||
    row.staffId !== seen.staffId ||
    row.periodsPerWeek !== seen.periodsPerWeek ||
    row.fromDate !== seen.fromDate ||
    row.toDate !== seen.toDate
  ) {
    throw new StaleError(CHANGED);
  }
  return row;
}

function assertAssignable(tx: DbExecutor, staffId: number): void {
  const person = tx
    .select({ kind: staff.kind, active: staff.active })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  if (!person || person.kind !== "teacher" || !person.active) {
    const message = "Chỉ chọn được giáo viên đang hoạt động.";
    throw new ActionError(message, { staffId: message });
  }
}

function assertDates(
  values: { fromDate: string | null; toDate: string | null },
  semester: Semester,
): void {
  const errors = dateErrors(values, semester);
  const [first] = Object.values(errors);
  if (first) throw new ActionError(first, errors);
}

/** Tra tên để ghép thông báo. */
function names(tx: DbExecutor) {
  const className = nameLookup(
    tx.select({ id: classes.id, name: classes.name }).from(classes).all(),
    "Lớp",
  );
  const subjectName = nameLookup(
    tx.select({ id: subjects.id, name: subjects.name }).from(subjects).all(),
    "Môn",
  );
  const teacher = staffNameLookup(
    tx.select({ id: staff.id, fullName: staff.fullName }).from(staff).all(),
  );
  return {
    className,
    subject: subjectName,
    teacher,
    lesson: (row: { classId: number; subjectId: number }) =>
      `${subjectName(row.subjectId)} lớp ${className(row.classId)}`,
  };
}

/** Số tiết của một phân công trong từng bản TKB, ngày hiệu lực sớm trước. */
function slotCounts(tx: DbExecutor, assignmentId: number): (SlotCount & { id: number })[] {
  return tx
    .select({
      id: timetableVersions.id,
      name: timetableVersions.name,
      status: timetableVersions.status,
      effectiveFrom: timetableVersions.effectiveFrom,
      periods: count(),
    })
    .from(timetableSlots)
    .innerJoin(timetableVersions, eq(timetableVersions.id, timetableSlots.versionId))
    .where(eq(timetableSlots.assignmentId, assignmentId))
    .groupBy(timetableVersions.id)
    .orderBy(timetableVersions.effectiveFrom, timetableVersions.id)
    .all();
}

export async function createAssignment(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { seen, ...values } = createSchema.parse(input);
    save((tx) => {
      const semester = findSemester(tx, values.semesterId);
      const room = tx
        .select({ schoolYearId: classes.schoolYearId })
        .from(classes)
        .where(eq(classes.id, values.classId))
        .get();
      const subject = tx.select().from(subjects).where(eq(subjects.id, values.subjectId)).get();
      if (!room || room.schoolYearId !== semester.schoolYearId || !subject) {
        throw new StaleError("Lớp hoặc môn không còn thuộc năm học của học kỳ này.");
      }
      assertAssignable(tx, values.staffId);
      assertDates(values, semester);
      const rows = assignmentsOf(tx, semester.id);
      const cell = rows.filter(
        (row) => row.classId === values.classId && row.subjectId === values.subjectId,
      );
      if (cellDigest(cell) !== seen) throw new StaleError(CHANGED);
      const overlap = findOverlap(rows, values);
      if (overlap) {
        const message = overlapMessage(names(tx).teacher(values.staffId), overlap);
        throw new ActionError(message, { staffId: message });
      }
      tx.insert(teachingAssignments).values(values).run();
    });
    return undefined;
  });
}

/** Đổi GV mà GV mới đang có tiết khác cùng giờ trong một bản nào đó thì từ chối, nêu rõ tiết. */
function assertNoClash(tx: DbExecutor, assignment: Assignment, staffId: number): void {
  const own = tx
    .select()
    .from(timetableSlots)
    .where(eq(timetableSlots.assignmentId, assignment.id))
    .all();
  if (own.length === 0) return;
  const busy = tx
    .select({
      versionId: timetableSlots.versionId,
      version: timetableVersions.name,
      weekday: timetableSlots.weekday,
      session: timetableSlots.session,
      period: timetableSlots.period,
      classId: timetableSlots.classId,
    })
    .from(timetableSlots)
    .innerJoin(timetableVersions, eq(timetableVersions.id, timetableSlots.versionId))
    .where(eq(timetableSlots.staffId, staffId))
    .all();
  const { className, teacher } = names(tx);
  const wanted = new Set(own.map((slot) => `${slot.versionId}@${cellKey(slot)}`));
  const clashes = busy
    .filter((slot) => wanted.has(`${slot.versionId}@${cellKey(slot)}`))
    .sort((a, b) => a.versionId - b.versionId || compareCells(a, b))
    .map(
      (slot) =>
        `- Bản "${slot.version}", ${cellLabel(slot)}: đang dạy lớp ${className(slot.classId)}`,
    );
  if (clashes.length > 0) {
    throw new ActionError(
      [`Không đổi được vì ${teacher(staffId)} bị trùng giờ:`, ...clashes].join("\n"),
    );
  }
}

function hasSubstitution(tx: DbExecutor, assignmentId: number): boolean {
  const slots = tx
    .select({ id: timetableSlots.id })
    .from(timetableSlots)
    .where(eq(timetableSlots.assignmentId, assignmentId));
  return (
    tx
      .select({ total: count() })
      .from(substitutions)
      .where(inArray(substitutions.slotId, slots))
      .get()!.total > 0
  );
}

/** Số lượt và khoảng ngày dạy thay của phân công nằm ngoài thời gian mới; `null` là không có. */
function substitutionsOutside(
  tx: DbExecutor,
  semester: Semester,
  assignmentId: number,
  { fromDate, toDate }: { fromDate: string | null; toDate: string | null },
): { total: number; first: string; last: string } | null {
  const from = fromDate ?? semester.startDate;
  const to = toDate ?? semester.endDate;
  const dates = tx
    .select({ date: substitutions.date })
    .from(substitutions)
    .innerJoin(timetableSlots, eq(timetableSlots.id, substitutions.slotId))
    .where(eq(timetableSlots.assignmentId, assignmentId))
    .all()
    .map((row) => row.date)
    .filter((date) => !isDateInRange(date, from, to))
    .sort();
  return dates.length > 0
    ? { total: dates.length, first: dates[0], last: dates[dates.length - 1] }
    : null;
}

/** Tên các bản đã công bố đang hoặc sẽ áp dụng mà còn tiết vào ngày phân công không dạy. */
function uncoveredVersions(
  tx: DbExecutor,
  semester: Semester,
  dates: { fromDate: string | null; toDate: string | null },
  counts: readonly { id: number }[],
): string[] {
  const versions = tx
    .select()
    .from(timetableVersions)
    .where(eq(timetableVersions.semesterId, semester.id))
    .all();
  return versions
    .filter(
      (version) =>
        version.status === "published" &&
        counts.some((item) => item.id === version.id) &&
        // Bị bản khác cùng ngày thay thế thì không áp dụng ngày nào.
        activeVersion(versions, version.effectiveFrom, [semester])?.id === version.id &&
        leavesUncovered(dates, appliedDates(version, versions, semester)),
    )
    .map((version) => version.name);
}

/** Sửa nhầm lẫn cho cả thời gian phân công. */
export async function updateAssignment(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id, seen, confirmed, ...values } = updateSchema.parse(input);
    save((tx) => {
      const row = findSeen(tx, id, seen);
      const semester = findSemester(tx, row.semesterId);
      const newTeacher = values.staffId !== row.staffId;
      const newDates = values.fromDate !== row.fromDate || values.toDate !== row.toDate;
      if (!newTeacher && !newDates && values.periodsPerWeek === row.periodsPerWeek) return;

      const { teacher, lesson } = names(tx);
      if (newTeacher) assertAssignable(tx, values.staffId);
      if (newDates) assertDates(values, semester);
      const overlap = findOverlap(assignmentsOf(tx, semester.id), { ...row, ...values }, id);
      if (overlap) {
        const message = overlapMessage(teacher(values.staffId), overlap);
        throw new ActionError(message, { staffId: message });
      }

      const counts = slotCounts(tx, id);
      if (newTeacher && hasSubstitution(tx, id)) {
        throw new ActionError(
          'Phân công này đã có tiết được dạy thay nên không sửa thẳng giáo viên. Hãy dùng "Đổi giáo viên từ ngày".',
        );
      }
      if (newTeacher) assertNoClash(tx, row, values.staffId);
      if (counts.length > 0) {
        const question = editQuestion({
          label: `phân công ${lesson(row)} của ${teacher(row.staffId)}`,
          before: { ...row, teacher: teacher(row.staffId) },
          after: { ...values, teacher: teacher(values.staffId) },
          counts,
          uncovered: newDates ? uncoveredVersions(tx, semester, values, counts) : [],
          substitutions: newDates ? substitutionsOutside(tx, semester, id, values) : null,
        });
        if (confirmed !== question) throw confirmation(question);
      }
      // Các tiết đã xếp đổi giáo viên theo (ON UPDATE CASCADE).
      tx.update(teachingAssignments).set(values).where(eq(teachingAssignments.id, id)).run();
    });
    return undefined;
  });
}

export async function deleteAssignment(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id, seen, confirmed } = deleteSchema.parse(input);
    save((tx) => {
      const row = findSeen(tx, id, seen);
      const { teacher, lesson } = names(tx);
      const counts = slotCounts(tx, id);
      const published = counts.filter((item) => item.status === "published");
      if (published.length > 0) {
        throw new ActionError(
          [
            "Phân công này có tiết trong thời khóa biểu đã công bố nên không xóa được:",
            ...published.map(versionLine),
            'Hãy đặt ngày kết thúc ở nút "Sửa", hoặc dùng "Đổi giáo viên từ ngày".',
          ].join("\n"),
        );
      }
      const question = deleteQuestion({
        label: `${lesson(row)} của ${teacher(row.staffId)}, ${rangeLabel(row).toLowerCase()}`,
        periodsPerWeek: row.periodsPerWeek,
        drafts: counts,
      });
      if (confirmed !== question) throw confirmation(question);
      tx.delete(timetableSlots).where(eq(timetableSlots.assignmentId, id)).run();
      tx.delete(teachingAssignments).where(eq(teachingAssignments.id, id)).run();
    });
    return undefined;
  });
}

export interface ReplaceResult {
  /** Bản nháp TKB đã tạo hoặc sửa tiếp; `null` là chỉ đổi phân công. */
  draft: { id: number; name: string; reused: boolean; unplaced: number } | null;
}

/**
 * Đóng phân công `row` vào hôm trước `date` và giao phần còn lại cho `staffId`; người này đang dạy cùng
 * lớp-môn thì gộp thành một phân công. Trả về các cặp phân công cũ, mới để chuyển tiết TKB, kèm câu nêu
 * việc gộp; không giao được thì chỉ trả về lý do và không ghi gì.
 */
function handOver(
  tx: DbExecutor,
  semester: Semester,
  row: Assignment,
  staffId: number,
  date: string,
): { problem: string } | { pairs: ReplacementPair[]; merge: string | null } {
  const { teacher, lesson } = names(tx);
  const receiver = `${lesson(row)}: ${teacher(staffId)}`;
  // Đọc lại mỗi lần: phân công xử lý ngay trước có thể vừa mở phân công cho người này ở cùng lớp-môn.
  const own = assignmentsOf(tx, semester.id).filter(
    (other) =>
      other.classId === row.classId &&
      other.subjectId === row.subjectId &&
      other.staffId === staffId,
  );
  const handover = planHandover(row, own, date, semester);
  if (handover.kind === "touching") {
    return {
      problem: `${receiver} đã có phân công liền kề hoặc trùng ngày (${rangeLabel(handover.other).toLowerCase()}). Hãy sửa hoặc xóa phân công đó trước.`,
    };
  }
  if (handover.kind === "ends_differ") {
    const endOf = ({ toDate }: { toDate: string | null }) => formatDate(toDate ?? semester.endDate);
    return {
      problem: `${receiver} đang dạy cùng lớp-môn đến ngày ${endOf(handover.current)}, còn phần giao thêm kết thúc ngày ${endOf(row)} nên không gộp được. Hãy sửa cho hai phân công kết thúc cùng ngày trước.`,
    };
  }

  const close = (id: number) =>
    tx
      .update(teachingAssignments)
      .set({ toDate: addDays(date, -1) })
      .where(eq(teachingAssignments.id, id))
      .run();
  close(row.id);
  if (handover.kind === "open") {
    const { id, ...values } = row;
    const created = tx
      .insert(teachingAssignments)
      .values({ ...values, staffId, fromDate: date })
      .returning({ id: teachingAssignments.id })
      .get();
    return { pairs: [{ fromAssignmentId: id, toAssignmentId: created.id }], merge: null };
  }

  const { current } = handover;
  const periodsPerWeek = sumPeriods([current.periodsPerWeek, row.periodsPerWeek]);
  const merge = `${receiver} đang dạy ${formatPeriods(current.periodsPerWeek)} tiết, nhận thêm ${formatPeriods(row.periodsPerWeek)} tiết, thành ${formatPeriods(periodsPerWeek)} tiết/tuần`;
  if (handover.kind === "add") {
    tx.update(teachingAssignments)
      .set({ periodsPerWeek })
      .where(eq(teachingAssignments.id, current.id))
      .run();
    return { pairs: [{ fromAssignmentId: row.id, toAssignmentId: current.id }], merge };
  }
  close(current.id);
  const { classId, subjectId } = row;
  const merged = tx
    .insert(teachingAssignments)
    .values({
      semesterId: semester.id,
      classId,
      subjectId,
      staffId,
      periodsPerWeek,
      fromDate: date,
      // Cùng ngày kết thúc; một bên để trống thì để trống, tức là đến hết học kỳ.
      toDate: current.toDate === row.toDate ? row.toDate : null,
    })
    .returning({ id: teachingAssignments.id })
    .get();
  return {
    pairs: [row.id, current.id].map((id) => ({ fromAssignmentId: id, toAssignmentId: merged.id })),
    merge,
  };
}

/**
 * Đổi giáo viên từ ngày `date` cho một hoặc nhiều phân công của cùng một GV. Mọi thay đổi được làm thử
 * trong transaction để tính đúng hệ quả; chưa đồng ý đúng câu hỏi đó thì hoàn tác toàn bộ.
 */
export async function replaceTeacher(input: unknown): Promise<ActionResult<ReplaceResult>> {
  return runAction(async () => {
    await requireAdmin();
    const { semesterId, date, changes, confirmed } = replaceSchema.parse(input);
    const load = await getSheetLoader();
    return save((tx) => {
      const semester = findSemester(tx, semesterId);
      if (!isDateInRange(date, semester.startDate, semester.endDate)) {
        const message = `Ngày đổi phải nằm trong học kỳ (${formatDate(semester.startDate)} - ${formatDate(semester.endDate)}).`;
        throw new ActionError(message, { date: message });
      }
      const { teacher, lesson } = names(tx);
      const old = changes.map(({ assignmentId, seen }) => {
        const row = findSeen(tx, assignmentId, seen);
        if (row.semesterId !== semesterId) throw new StaleError(CHANGED);
        return row;
      });
      if (
        new Set(old.map((row) => row.id)).size !== old.length ||
        new Set(old.map((row) => row.staffId)).size !== 1
      ) {
        throw new ActionError("Mỗi lần chỉ đổi các phân công khác nhau của cùng một giáo viên.");
      }

      // Ghi dần từng phân công, gom mọi lý do từ chối rồi mới ném: transaction hoàn tác phần đã ghi.
      const problems: string[] = [];
      const pairs: ReplacementPair[] = [];
      const merges: string[] = [];
      old.forEach((row, index) => {
        const { staffId } = changes[index];
        const label = lesson(row);
        const dateProblem = replacementDateProblem(row, date, semester, label);
        if (dateProblem || staffId === row.staffId) {
          problems.push(dateProblem ?? `${label}: hãy chọn giáo viên khác.`);
          return;
        }
        assertAssignable(tx, staffId);
        const result = handOver(tx, semester, row, staffId, date);
        if ("problem" in result) {
          problems.push(result.problem);
          return;
        }
        pairs.push(...result.pairs);
        if (result.merge) merges.push(result.merge);
      });
      if (problems.length > 0) throw new ActionError(problems.join("\n"));

      const assignmentIds = pairs.map((pair) => pair.fromAssignmentId);
      const impact = timetableImpact(tx, { assignmentIds, date });
      const draft = createReplacementDraft(tx, load, { pairs, date });

      const question = replaceQuestion({
        date,
        today: today(),
        changes: old.map(
          (row, index) =>
            `${lesson(row)}: ${teacher(row.staffId)} → ${teacher(changes[index].staffId)}`,
        ),
        merges,
        current: impact.current,
        draft,
        later: impact.later,
        otherDrafts: impact.drafts.filter((item) => item.id !== draft?.id),
      });
      if (confirmed !== question) throw confirmation(question);
      return {
        draft: draft && {
          id: draft.id,
          name: draft.name,
          reused: draft.reused,
          unplaced: draft.unplaced.length,
        },
      };
    });
  });
}

/** Một dòng cho mỗi lớp: "- Lớp 6A: Toán - Lê Minh Đức (4); ...". */
function copyLines(tx: DbExecutor, schoolYearId: number, { rows }: CopyPlan): string[] {
  const { className, subject, teacher } = names(tx);
  const order = new Intl.Collator("vi", { numeric: true });
  return tx
    .select({ id: classes.id, grade: classes.grade, name: classes.name })
    .from(classes)
    .where(eq(classes.schoolYearId, schoolYearId))
    .all()
    .sort((a, b) => a.grade - b.grade || order.compare(a.name, b.name))
    .flatMap(({ id }) => {
      const own = rows
        .filter((row) => row.classId === id)
        .sort((a, b) => a.subjectId - b.subjectId || a.staffId - b.staffId)
        .map(
          (row) =>
            `${subject(row.subjectId)} - ${teacher(row.staffId)} (${formatPeriods(row.periodsPerWeek)})`,
        );
      return own.length > 0 ? [`- Lớp ${className(id)}: ${own.join("; ")}`] : [];
    });
}

/** Chép phân công học kỳ 1 sang học kỳ 2 (đang chọn) của cùng năm học. */
export async function copyFromFirstSemester(
  input: unknown,
): Promise<ActionResult<{ copied: number; skipped: string[] }>> {
  return runAction(async () => {
    await requireAdmin();
    const { semesterId, confirmed } = copySchema.parse(input);
    return save((tx) => {
      const target = findSemester(tx, semesterId);
      const source = tx
        .select()
        .from(semesters)
        .where(and(eq(semesters.schoolYearId, target.schoolYearId), eq(semesters.number, 1)))
        .get();
      if (target.number !== 2 || !source) {
        throw new ActionError("Chỉ chép được từ học kỳ 1 sang học kỳ 2 của cùng năm học.");
      }
      const plan = planCopy({
        source: assignmentsOf(tx, source.id),
        sourceEndDate: source.endDate,
        existing: assignmentsOf(tx, target.id),
        activeStaff: new Set(
          tx
            .select({ id: staff.id })
            .from(staff)
            .where(and(eq(staff.kind, "teacher"), eq(staff.active, true)))
            .all()
            .map((row) => row.id),
        ),
        classes: tx
          .select({ id: classes.id, grade: classes.grade })
          .from(classes)
          .where(eq(classes.schoolYearId, target.schoolYearId))
          .all(),
        curriculum: tx
          .select()
          .from(curriculum)
          .where(
            and(
              eq(curriculum.schoolYearId, target.schoolYearId),
              eq(curriculum.semesterNumber, 2),
            ),
          )
          .all(),
      });
      const skipped = skippedLines(plan.skipped);
      if (plan.rows.length === 0) {
        throw new ActionError(["Không có phân công nào để chép.", ...skipped].join("\n"));
      }
      const question = copyQuestion(plan, copyLines(tx, target.schoolYearId, plan));
      if (confirmed !== question) throw confirmation(question);
      tx.insert(teachingAssignments)
        .values(plan.rows.map((row) => ({ ...row, semesterId })))
        .run();
      return { copied: plan.rows.length, skipped };
    });
  });
}
