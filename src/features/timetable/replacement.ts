/**
 * Phần thời khóa biểu của việc đổi giáo viên từ một ngày, để trang Phân công gọi ngay trong transaction
 * đang sửa phân công. Không phải Server Action: nơi gọi đã `requireAdmin()`.
 */
import "server-only";
import { and, count, desc, eq, gte, inArray, lt } from "drizzle-orm";
import type { DbExecutor } from "@/db/client";
import { semesters, teachingAssignments, timetableSlots, timetableVersions } from "@/db/schema";
import {
  activeVersion,
  cellLabel,
  compareCells,
  findPlacementConflicts,
  formatDate,
  isAssignmentActive,
  nameLookup,
  staffNameLookup,
  type TimetableSlot,
} from "@/domain";
import type { getSheetLoader } from "./queries";

type Version = typeof timetableVersions.$inferSelect;

function insertSlots(tx: DbExecutor, versionId: number, slots: readonly TimetableSlot[]): void {
  const rows = slots.map(({ weekday, session, period, assignmentId, classId, staffId }) => ({
    versionId,
    weekday,
    session,
    period,
    assignmentId,
    classId,
    staffId,
  }));
  if (rows.length > 0) tx.insert(timetableSlots).values(rows).run();
}

/** Tạo một bản nháp với các tiết cho sẵn. */
export function insertDraft(
  tx: DbExecutor,
  values: Pick<Version, "semesterId" | "name" | "effectiveFrom">,
  slots: readonly TimetableSlot[],
): Version {
  const draft = tx.insert(timetableVersions).values(values).returning().get();
  insertSlots(tx, draft.id, slots);
  return draft;
}

/** Trả về hàm tra bản đã công bố áp dụng vào một ngày. */
function versionLookup(tx: DbExecutor) {
  const versions = tx.select().from(timetableVersions).all();
  const semesterRows = tx.select().from(semesters).all();
  return { versions, versionOn: (date: string) => activeVersion(versions, date, semesterRows) };
}

export interface AffectedVersion {
  id: number;
  name: string;
  effectiveFrom: string;
  /** Tổng số tiết của các phân công đang xét trong bản này. */
  periods: number;
}

export interface TimetableImpact {
  /** Bản đã công bố áp dụng vào ngày đó, kể cả khi không có tiết nào của các phân công; `null` là không có bản. */
  current: AffectedVersion | null;
  /** Các bản đã công bố bắt đầu áp dụng sau ngày đó mà còn tiết của các phân công, sớm nhất trước. */
  later: AffectedVersion[];
  /** Các bản nháp áp dụng từ ngày đó trở đi mà còn tiết của các phân công, sớm nhất trước. */
  drafts: AffectedVersion[];
}

/**
 * Các bản TKB bị ảnh hưởng nếu các phân công `assignmentIds` không còn dạy từ ngày `date`. Bản đã công bố
 * mà bị bản khác cùng ngày thay thế thì không áp dụng ngày nào nên không nêu.
 */
export function timetableImpact(
  tx: DbExecutor,
  { assignmentIds, date }: { assignmentIds: readonly number[]; date: string },
): TimetableImpact {
  const periods = new Map(
    tx
      .select({ versionId: timetableSlots.versionId, total: count() })
      .from(timetableSlots)
      .where(inArray(timetableSlots.assignmentId, [...assignmentIds]))
      .groupBy(timetableSlots.versionId)
      .all()
      .map((row) => [row.versionId, row.total]),
  );
  const affected = ({ id, name, effectiveFrom }: Version): AffectedVersion => ({
    id,
    name,
    effectiveFrom,
    periods: periods.get(id) ?? 0,
  });
  const { versions, versionOn } = versionLookup(tx);
  const current = versionOn(date);
  const holding = versions
    .filter((version) => periods.has(version.id))
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.id - b.id);
  return {
    current: current && affected(current),
    later: holding
      .filter(
        ({ id, status, effectiveFrom }) =>
          status === "published" && effectiveFrom > date && versionOn(effectiveFrom)?.id === id,
      )
      .map(affected),
    drafts: holding
      .filter(({ status, effectiveFrom }) => status === "draft" && effectiveFrom >= date)
      .map(affected),
  };
}

export interface ReplacementPair {
  fromAssignmentId: number;
  toAssignmentId: number;
}

export interface ReplacementDraft {
  id: number;
  name: string;
  /** Tổng số tiết đã chuyển sang phân công mới. */
  moved: number;
  /** Tiết để trống: "Toán lớp 6A, Thứ Hai, tiết 3 buổi sáng: Lê Minh Đức đang dạy lớp 7B tiết này". */
  unplaced: string[];
  /**
   * Tiết còn lại trong bản nháp của phân công không dạy vào ngày đó, khiến bản chưa công bố được:
   * "Toán lớp 6A (Lê Minh Đức): 4 tiết".
   */
  inactive: string[];
  /** Tên bản nháp áp dụng trước ngày đó đã xử lý hết các phân công trên; `null` là không có. */
  handledBy: string | null;
  /** `true` khi sửa tiếp vào bản nháp đang có của ngày đó, `false` khi tạo bản mới. */
  reused: boolean;
}

/**
 * Bản nháp mới nhất áp dụng trước `date` mà không còn tiết của phân công nào trong `stale`, và đã có
 * tiết của phân công khác cùng lớp, môn thay vào. Chỉ xét bản mà công bố xong thì áp dụng vào `date`,
 * tức không sớm hơn bản `current` đang áp dụng ngày đó.
 */
function earlierDraftHandling(
  tx: DbExecutor,
  current: Version | null,
  stale: readonly { id: number; classId: number; subjectId: number }[],
  date: string,
): string | null {
  if (stale.length === 0 || !current) return null;
  const drafts = tx
    .select()
    .from(timetableVersions)
    .where(
      and(
        eq(timetableVersions.semesterId, current.semesterId),
        eq(timetableVersions.status, "draft"),
        gte(timetableVersions.effectiveFrom, current.effectiveFrom),
        lt(timetableVersions.effectiveFrom, date),
      ),
    )
    .orderBy(desc(timetableVersions.effectiveFrom), desc(timetableVersions.id))
    .all();
  const found = drafts.find((draft) => {
    const lessons = tx
      .select({
        id: teachingAssignments.id,
        classId: teachingAssignments.classId,
        subjectId: teachingAssignments.subjectId,
      })
      .from(timetableSlots)
      .innerJoin(teachingAssignments, eq(teachingAssignments.id, timetableSlots.assignmentId))
      .where(eq(timetableSlots.versionId, draft.id))
      .all();
    return stale.every(
      (old) =>
        !lessons.some((lesson) => lesson.id === old.id) &&
        lessons.some(
          (lesson) => lesson.classId === old.classId && lesson.subjectId === old.subjectId,
        ),
    );
  });
  return found?.name ?? null;
}

/** Bản nháp mới nhất áp dụng đúng ngày `date` mà còn tiết của các phân công. */
function draftHolding(tx: DbExecutor, assignmentIds: readonly number[], date: string) {
  return tx
    .select()
    .from(timetableVersions)
    .where(
      and(
        eq(timetableVersions.status, "draft"),
        eq(timetableVersions.effectiveFrom, date),
        inArray(
          timetableVersions.id,
          tx
            .select({ id: timetableSlots.versionId })
            .from(timetableSlots)
            .where(inArray(timetableSlots.assignmentId, [...assignmentIds])),
        ),
      ),
    )
    .orderBy(desc(timetableVersions.id))
    .get();
}

/**
 * Chuyển tiết của từng phân công cũ sang phân công mới tương ứng trong MỘT bản nháp áp dụng từ `date`;
 * mỗi phân công cũ chỉ có trong một cặp, nhiều phân công cũ có thể gộp vào cùng một phân công mới. Đã
 * có bản nháp đúng ngày đó còn tiết của phân công cũ thì sửa ngay trong bản đó (đổi hai lần cùng ngày
 * mà ra hai bản thì không bản nào công bố được), chưa có thì chép bản đã công bố áp dụng vào ngày đó
 * thành bản mới. Tiết không chuyển được (GV mới đang bận, hoặc phân công mới ít tiết hơn) thì để trống;
 * tiết mà GV của phân công mới vốn đang dạy thì luôn giữ nguyên chỗ. Tiết của phân công khác đã hết hiệu
 * lực vẫn giữ để người dùng thấy lỗi.
 *
 * Trả `null` và không ghi gì khi không có bản nháp như trên, và ngày đó chưa có bản công bố hoặc bản đó
 * không có tiết của phân công cũ nào. Gọi sau khi đã ghi các phân công mới; `load` lấy từ
 * `await getSheetLoader()` trước khi mở transaction.
 */
export function createReplacementDraft(
  tx: DbExecutor,
  load: Awaited<ReturnType<typeof getSheetLoader>>,
  { pairs, date }: { pairs: readonly ReplacementPair[]; date: string },
): ReplacementDraft | null {
  const oldIds = pairs.map((pair) => pair.fromAssignmentId);
  const existing = draftHolding(tx, oldIds, date);
  const current = versionLookup(tx).versionOn(date);
  const source = existing ?? current;
  if (!source) return null;
  const sheet = load(
    tx,
    source,
    pairs.map((pair) => pair.toAssignmentId),
  );
  const changes = pairs
    .map(({ fromAssignmentId, toAssignmentId }) => ({
      toAssignmentId,
      replaced: sheet.slots
        .filter((slot) => slot.assignmentId === fromAssignmentId)
        .sort(compareCells),
    }))
    .filter((change) => change.replaced.length > 0);
  if (changes.length === 0) return null;

  const className = nameLookup(sheet.classes, "Lớp");
  const subjects = new Map(sheet.subjects.map((subject) => [subject.id, subject]));
  const applied = { ...sheet.applied, from: date };
  const staffName = staffNameLookup(sheet.staff);
  const targets = new Map(sheet.assignments.map((item) => [item.id, item]));
  // Gỡ hết tiết cũ rồi mới xếp, để hai GV đổi lớp cho nhau ở cùng một tiết không bị coi là trùng giờ.
  const removed = new Set(oldIds);
  const slots = sheet.slots.filter((slot) => !removed.has(slot.assignmentId));
  // Gộp phân công: tiết người nhận vốn đang dạy trở lại đúng chỗ ở mọi lớp trước, chỉ đổi phân công.
  // Xong mới xếp tiết nhận thêm, nên chỉ tiết nhận thêm mới có thể phải để trống.
  const added: TimetableSlot[] = changes.flatMap(({ toAssignmentId, replaced }) =>
    replaced
      .filter((slot) => slot.staffId === targets.get(toAssignmentId)?.staffId)
      .map((slot) => ({ ...slot, assignmentId: toAssignmentId })),
  );
  slots.push(...added);
  const kept = new Set(added.map((slot) => slot.id));
  const received = new Set<number>();
  const unplaced: string[] = [];
  // Nhiều phân công cũ gộp vào một phân công mới thì vẫn là một lớp-môn.
  const total = new Set(changes.map((change) => change.toAssignmentId)).size;
  let name = `Đổi giáo viên ${total} phân công từ ${formatDate(date)}`;
  for (const { toAssignmentId, replaced } of changes) {
    const target = targets.get(toAssignmentId);
    if (!target) throw new Error(`Phân công ${toAssignmentId} không thuộc học kỳ của ngày ${date}.`);
    const { classId, staffId } = target;
    const subject = subjects.get(target.subjectId);
    if (total === 1) {
      // Danh mục giới hạn tên ngắn của môn và tên lớp 20 ký tự nên không quá độ dài tên bản cho phép.
      name = `Đổi giáo viên ${subject?.shortName} lớp ${className(classId)} từ ${formatDate(date)}`;
    }
    for (const slot of replaced) {
      if (kept.has(slot.id)) continue;
      const next = { ...slot, assignmentId: toAssignmentId, classId, staffId };
      const conflicts = findPlacementConflicts({ ...sheet, applied, slots }, next);
      if (conflicts.length === 0) {
        slots.push(next);
        added.push(next);
        received.add(next.id);
      } else {
        const reasons = conflicts
          .map(({ code, message, slotId }) => {
            const busy = slots.find((item) => item.id === slotId);
            return code === "staff_busy" && busy && received.has(busy.id)
              ? `${staffName(staffId)} vừa nhận tiết của lớp ${className(busy.classId)} cùng giờ này`
              : message;
          })
          .join("; ");
        unplaced.push(`${subject?.name} lớp ${className(classId)}, ${cellLabel(slot)}: ${reasons}`);
      }
    }
  }

  const moved = added.length;
  const stale = sheet.assignments.filter(
    (item) =>
      !isAssignmentActive(item, date) && slots.some((slot) => slot.assignmentId === item.id),
  );
  const inactive = stale.map((item) => {
    const periods = slots.filter((slot) => slot.assignmentId === item.id).length;
    return `${subjects.get(item.subjectId)?.name} lớp ${className(item.classId)} (${staffName(item.staffId)}): ${periods} tiết`;
  });
  const handledBy = earlierDraftHandling(tx, current, stale, date);
  const outcome = { moved, unplaced, inactive, handledBy };
  if (existing) {
    tx.delete(timetableSlots)
      .where(
        and(
          eq(timetableSlots.versionId, existing.id),
          inArray(timetableSlots.assignmentId, oldIds),
        ),
      )
      .run();
    insertSlots(tx, existing.id, added);
    return { id: existing.id, name: existing.name, ...outcome, reused: true };
  }
  const { semesterId } = source;
  const draft = insertDraft(tx, { semesterId, name, effectiveFrom: date }, slots);
  return { id: draft.id, name, ...outcome, reused: false };
}
