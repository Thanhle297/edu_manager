/**
 * Phần thời khóa biểu của việc đổi giáo viên từ một ngày, để trang Phân công gọi ngay trong transaction
 * đang sửa phân công. Không phải Server Action: nơi gọi đã `requireAdmin()`.
 */
import "server-only";
import { count, inArray } from "drizzle-orm";
import type { DbExecutor } from "@/db/client";
import { semesters, timetableSlots, timetableVersions } from "@/db/schema";
import {
  activeVersion,
  cellLabel,
  compareCells,
  findPlacementConflicts,
  formatDate,
  nameLookup,
  type TimetableSlot,
} from "@/domain";
import type { getSheetLoader } from "./queries";

type Version = typeof timetableVersions.$inferSelect;

/** Tạo một bản nháp với các tiết cho sẵn. */
export function insertDraft(
  tx: DbExecutor,
  values: Pick<Version, "semesterId" | "name" | "effectiveFrom">,
  slots: readonly TimetableSlot[],
): Version {
  const draft = tx.insert(timetableVersions).values(values).returning().get();
  const rows = slots.map(({ weekday, session, period, assignmentId, classId, staffId }) => ({
    versionId: draft.id,
    weekday,
    session,
    period,
    assignmentId,
    classId,
    staffId,
  }));
  if (rows.length > 0) tx.insert(timetableSlots).values(rows).run();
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
}

/**
 * Tạo MỘT bản nháp áp dụng từ `date`: chép bản đã công bố áp dụng vào ngày đó, chuyển tiết của từng phân
 * công cũ sang phân công mới tương ứng; mỗi phân công cũ chỉ có trong một cặp. Tiết không chuyển được (GV
 * mới đang bận, hoặc phân công mới ít tiết hơn) thì để trống. Tiết của phân công khác đã hết hiệu lực vẫn
 * giữ để người dùng thấy lỗi.
 *
 * Trả `null` và không ghi gì khi ngày đó chưa có bản công bố, hoặc bản đó không có tiết của phân công cũ
 * nào. Gọi sau khi đã ghi các phân công mới; `load` lấy từ `await getSheetLoader()` trước khi mở
 * transaction.
 */
export function createReplacementDraft(
  tx: DbExecutor,
  load: Awaited<ReturnType<typeof getSheetLoader>>,
  { pairs, date }: { pairs: readonly ReplacementPair[]; date: string },
): ReplacementDraft | null {
  const source = versionLookup(tx).versionOn(date);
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
  // Gỡ hết tiết cũ rồi mới xếp, để hai GV đổi lớp cho nhau ở cùng một tiết không bị coi là trùng giờ.
  const removed = new Set(pairs.map((pair) => pair.fromAssignmentId));
  const slots = sheet.slots.filter((slot) => !removed.has(slot.assignmentId));
  const unplaced: string[] = [];
  let moved = 0;
  let name = `Đổi giáo viên ${changes.length} phân công từ ${formatDate(date)}`;
  for (const { toAssignmentId, replaced } of changes) {
    const target = sheet.assignments.find((item) => item.id === toAssignmentId);
    if (!target) throw new Error(`Phân công ${toAssignmentId} không thuộc học kỳ của ngày ${date}.`);
    const { classId, staffId } = target;
    const subject = subjects.get(target.subjectId);
    if (changes.length === 1) {
      // Danh mục giới hạn tên ngắn của môn và tên lớp 20 ký tự nên không quá độ dài tên bản cho phép.
      name = `Đổi giáo viên ${subject?.shortName} lớp ${className(classId)} từ ${formatDate(date)}`;
    }
    for (const slot of replaced) {
      const next = { ...slot, assignmentId: toAssignmentId, classId, staffId };
      const conflicts = findPlacementConflicts({ ...sheet, applied, slots }, next);
      if (conflicts.length === 0) {
        slots.push(next);
        moved += 1;
      } else {
        const reasons = conflicts.map((conflict) => conflict.message).join("; ");
        unplaced.push(`${subject?.name} lớp ${className(classId)}, ${cellLabel(slot)}: ${reasons}`);
      }
    }
  }

  const { semesterId } = source;
  const draft = insertDraft(tx, { semesterId, name, effectiveFrom: date }, slots);
  return { id: draft.id, name, moved, unplaced };
}
