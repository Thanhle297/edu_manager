"use server";

import { and, eq, inArray, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, type DbExecutor } from "@/db/client";
import { leaves, staff, substitutions } from "@/db/schema";
import {
  affectedDuties,
  affectedSlots,
  compareVietnameseNames,
  formatDate,
  hasEnded,
  isHoliday,
  leaveCovers,
  nameLookup,
  type Leave,
} from "@/domain";
import { ActionError, runAction, type ActionResult } from "@/lib/action";
import { now } from "@/lib/now";
import { today } from "@/lib/today";
import { write } from "@/lib/usage";
import { requireAdmin } from "@/server/authz";
import { dayTitle, lessonTitle } from "./lesson-title";
import { getSubstitutionContextLoader } from "./queries";
import {
  clashingSubstitutions,
  compareLessons,
  dayContext,
  holidayProblem,
  leavesOverlap,
  personLookup,
  rankSubstitutes,
  releasedSubstitutions,
  requestProblem,
  substituteBlocks,
  withoutLesson,
  type BoardContext,
  type Person,
  type SubstitutionRecord,
} from "./rules";
import {
  assignSchema,
  deleteLeaveSchema,
  leavePreviewSchema,
  leaveSessionLabel,
  lessonSchema,
  saveLeaveSchema,
  unassignSchema,
  type SeenLeave,
} from "./schemas";

/** Giao diện đang hiển thị dữ liệu cũ. */
class StaleError extends ActionError {}

/** Kiểm tra rồi ghi trong một transaction `immediate`; lệch dữ liệu thì làm mới trang. */
function change(run: (tx: DbExecutor) => void): void {
  try {
    write(getDb(), run);
  } catch (error) {
    if (error instanceof StaleError) revalidatePath("/day-thay");
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Nghỉ phép
// ---------------------------------------------------------------------------

/** Ví dụ "Thứ Tư 13/01/2027, tiết 2 buổi sáng, lớp 6A (Trần Văn Khải dạy thay Lê Minh Đức)". */
function describe(context: BoardContext, records: readonly SubstitutionRecord[]): string[] {
  const person = personLookup(context.staff);
  const className = nameLookup(context.classes, "Lớp");
  // Dữ liệu nạp lên luôn có ô TKB của mọi lượt dạy thay.
  const classOf = new Map(context.slots.map((slot) => [slot.id, slot.classId]));
  return [...records].sort(compareLessons).map((item) => {
    const title = lessonTitle({ ...item, className: className(classOf.get(item.slotId)!) });
    return `${title} (${person(item.substituteStaffId).fullName} dạy thay ${person(item.absentStaffId).fullName})`;
  });
}

interface ReleasedRecords {
  /** Đã diễn ra: giữ lại vì liên quan tính công. */
  ended: SubstitutionRecord[];
  /** Chưa diễn ra: xóa cùng lúc với việc sửa đơn. */
  upcoming: SubstitutionRecord[];
  /** Rơi vào ngày trường nghỉ nên đang bị ẩn và không tính: giữ lại. */
  onHoliday: SubstitutionRecord[];
}

/** Các lượt dạy thay cho `staffId` không còn đơn nào phủ khi đơn nghỉ đổi từ `before` sang `after`. */
function findReleased(
  tx: DbExecutor,
  context: BoardContext,
  staffId: number,
  before: readonly Leave[],
  after: readonly Leave[],
): ReleasedRecords {
  const moment = now();
  const released = releasedSubstitutions(context.substitutions, staffId, before, after);
  const ended = released.filter((item) => hasEnded(context.periodTimes, item, moment));
  // `context` không có lượt rơi vào ngày trường nghỉ nên phải đọc riêng.
  const hidden = tx
    .select()
    .from(substitutions)
    .where(eq(substitutions.absentStaffId, staffId))
    .all()
    .filter((item) => isHoliday(item.date, context.holidays));
  return {
    ended,
    upcoming: released.filter((item) => !ended.includes(item)),
    onHoliday: releasedSubstitutions(hidden, staffId, before, after),
  };
}

/**
 * Hỏi lại trước khi ghi nếu thay đổi đụng tới lượt dạy thay. Câu trả lời đồng ý phải kèm đúng `token`
 * của các lượt đã nêu: có lượt vừa được thêm hay đổi người thì hỏi lại từ đầu chứ không xóa âm thầm.
 */
function askAbout(
  context: BoardContext,
  {
    ended,
    upcoming,
    onHoliday,
    clashing,
  }: ReleasedRecords & { clashing: SubstitutionRecord[] },
  agreed: string | undefined,
): void {
  const groups: [records: SubstitutionRecord[], intro: (count: number) => string][] = [
    [upcoming, (count) => `Sẽ xóa ${count} lượt dạy thay không còn thuộc đơn nghỉ`],
    [
      ended,
      (count) => `Giữ lại ${count} lượt dạy thay đã diễn ra (liên quan tính công) dù không còn đơn nghỉ`,
    ],
    [
      onHoliday,
      (count) =>
        `Giữ lại ${count} lượt dạy thay rơi vào ngày trường nghỉ dù không còn đơn nghỉ, các lượt này không tính (sau này bỏ ngày nghỉ thì cần xem lại)`,
    ],
    [clashing, (count) => `Người nghỉ đang được phân dạy thay ${count} lượt, cần tìm người khác`],
  ];
  const asked = groups.filter(([records]) => records.length > 0);
  if (asked.length === 0) return;
  // Giữ cả nhóm rỗng: một tiết vừa kết thúc trong lúc hỏi thì chuyển nhóm, câu trả lời cũ hết hiệu lực.
  const token = groups
    .map(([records]) => records.map((item) => `${item.id}:${item.substituteStaffId}`).join(","))
    .join("|");
  if (agreed === token) return;
  const message = asked
    .map(([records, intro]) => `${intro(records.length)}: ${describe(context, records).join("; ")}.`)
    .join(" ");
  throw new ActionError(message, { confirm: message, token });
}

function deleteSubstitutions(tx: DbExecutor, records: readonly SubstitutionRecord[]): void {
  if (records.length === 0) return;
  const ids = records.map((item) => item.id);
  tx.delete(substitutions).where(inArray(substitutions.id, ids)).run();
}

function readSeenLeave(tx: DbExecutor, id: number, expected: SeenLeave | null) {
  const current = tx.select().from(leaves).where(eq(leaves.id, id)).get();
  const keys = ["staffId", "fromDate", "toDate", "session", "reason"] as const;
  if (!current || !expected || keys.some((key) => current[key] !== expected[key])) {
    throw new StaleError("Đơn nghỉ này vừa được người khác cập nhật, hãy xem lại.");
  }
  return current;
}

export interface LeavePreview {
  lessons: number;
  /** Mỗi phần tử mô tả một ca trực bán trú của người nghỉ. */
  duties: string[];
  /** Mỗi phần tử mô tả một lượt dạy thay mà người nghỉ đang nhận. */
  clashing: string[];
}

/** Số tiết và ca trực bị ảnh hưởng nếu ghi nhận đơn nghỉ này; không ghi gì. */
export async function previewLeave(input: unknown): Promise<ActionResult<LeavePreview>> {
  return runAction(async () => {
    await requireAdmin();
    const leave = leavePreviewSchema.parse(input);
    const load = await getSubstitutionContextLoader();
    const context = load(getDb(), leave.fromDate, leave.toDate);
    const shiftName = nameLookup(context.shifts, "Ca");
    return {
      lessons: affectedSlots(leave, context).length,
      duties: affectedDuties(leave, context.duties, context.shifts).map(
        (duty) => `${dayTitle(duty.date)}, ${shiftName(duty.shiftId)}`,
      ),
      clashing: describe(context, clashingSubstitutions(context.substitutions, leave)),
    };
  });
}

export async function saveLeave(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id, expected, agreed, ...leave } = saveLeaveSchema.parse(input);
    const load = await getSubstitutionContextLoader();
    change((tx) => {
      const current = id === null ? null : readSeenLeave(tx, id, expected);
      if (current && current.staffId !== leave.staffId) {
        throw new ActionError("Không đổi được người nghỉ của đơn đã ghi. Hãy xóa đơn và ghi lại.");
      }
      const person = tx
        .select({ fullName: staff.fullName, active: staff.active })
        .from(staff)
        .where(eq(staff.id, leave.staffId))
        .get();
      if (!person) throw new ActionError("Không tìm thấy người nghỉ.");
      if (!current && !person.active) {
        throw new ActionError(`${person.fullName} đã ngừng hoạt động.`);
      }
      const others = tx
        .select()
        .from(leaves)
        .where(
          and(eq(leaves.staffId, leave.staffId), id === null ? undefined : ne(leaves.id, id)),
        )
        .all();
      const overlap = others.find((item) => leavesOverlap(item, leave));
      if (overlap) {
        const message = `${person.fullName} đã có đơn nghỉ trùng: từ ${formatDate(overlap.fromDate)} đến ${formatDate(overlap.toDate)}, ${leaveSessionLabel(overlap.session).toLowerCase()}.`;
        throw new ActionError(message, { fromDate: message });
      }

      const dates = [leave, ...(current ? [current] : [])]
        .flatMap((item) => [item.fromDate, item.toDate])
        .sort();
      const context = load(tx, dates[0], dates[dates.length - 1]);
      const released = findReleased(
        tx,
        context,
        leave.staffId,
        current ? [current, ...others] : others,
        [leave, ...others],
      );
      // Lượt đã trùng với đơn cũ thì đã hỏi ở lần ghi trước.
      const clashing = clashingSubstitutions(context.substitutions, leave).filter(
        (item) => !current || !leaveCovers(current, item.date, item.session),
      );
      askAbout(context, { ...released, clashing }, agreed);

      deleteSubstitutions(tx, released.upcoming);
      if (id === null) tx.insert(leaves).values(leave).run();
      else tx.update(leaves).set(leave).where(eq(leaves.id, id)).run();
    });
    return undefined;
  });
}

export async function deleteLeave(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id, expected, agreed } = deleteLeaveSchema.parse(input);
    const load = await getSubstitutionContextLoader();
    change((tx) => {
      const current = readSeenLeave(tx, id, expected);
      const others: Leave[] = tx
        .select()
        .from(leaves)
        .where(and(eq(leaves.staffId, current.staffId), ne(leaves.id, id)))
        .all();
      const context = load(tx, current.fromDate, current.toDate);
      const released = findReleased(tx, context, current.staffId, [current], others);
      askAbout(context, { ...released, clashing: [] }, agreed);
      deleteSubstitutions(tx, released.upcoming);
      tx.delete(leaves).where(eq(leaves.id, id)).run();
    });
    return undefined;
  });
}

// ---------------------------------------------------------------------------
// Dạy thay
// ---------------------------------------------------------------------------

export interface SubstituteOption extends Person {
  reasons: string[];
}

export interface SubstituteOptions {
  /** Người nhận được, tốt nhất đứng đầu. */
  available: SubstituteOption[];
  /** Người không nhận được kèm lý do, xếp theo tên. */
  blocked: SubstituteOption[];
}

export async function listSubstitutes(input: unknown): Promise<ActionResult<SubstituteOptions>> {
  return runAction(async () => {
    await requireAdmin();
    const request = lessonSchema.parse(input);
    const load = await getSubstitutionContextLoader();
    const loaded = load(getDb(), request.date, request.date, request.slotId);
    const problem = requestProblem(loaded, request);
    if (problem) throw new ActionError(problem);
    // Bỏ người đang được phân ra để họ cũng được xét lại như mọi người.
    const context = withoutLesson(loaded, request);
    const person = personLookup(context.staff);
    const currentDate = today();
    const available = rankSubstitutes(context, request, currentDate);
    const chosen = new Set(available.map((item) => item.staffId));
    const day = dayContext(context, request.date);
    return {
      available,
      blocked: context.staff
        .filter((item) => (item.active || request.date < currentDate) && !chosen.has(item.id))
        .map((item) => ({
          ...person(item.id),
          reasons: substituteBlocks(day, request, item.id, currentDate),
        }))
        .sort((a, b) => compareVietnameseNames(a.fullName, b.fullName) || a.staffId - b.staffId),
    };
  });
}

type SeenSubstitution = { id: number; staffId: number; note: string | null } | null;

/** Lượt dạy thay hiện có của tiết, sau khi chắc rằng giao diện đang thấy đúng như vậy. */
function readSeenSubstitution(
  context: BoardContext,
  { date, slotId, expected }: { date: string; slotId: number; expected: SeenSubstitution },
): SubstitutionRecord | null {
  // Lượt ghi trước khi trường khai ngày nghỉ thì giữ nguyên, trang cũ cũng không sửa hay bỏ được.
  const holiday = holidayProblem(context, date);
  if (holiday) throw new StaleError(holiday);
  const current =
    context.substitutions.find((item) => item.date === date && item.slotId === slotId) ?? null;
  const same =
    current?.id === expected?.id &&
    current?.substituteStaffId === expected?.staffId &&
    current?.note === expected?.note;
  if (!same) {
    const { fullName } = personLookup(context.staff)(current?.substituteStaffId ?? 0);
    throw new StaleError(
      `Tiết này vừa được người khác cập nhật (${current ? `đang phân ${fullName}` : "chưa có người dạy thay"}), hãy xem lại.`,
    );
  }
  return current;
}

/** Gán người dạy thay, đổi sang người khác, hoặc chỉ sửa ghi chú khi giữ nguyên người. */
export async function assignSubstitute(input: unknown): Promise<ActionResult> {
  return runAction(
    async () => {
      await requireAdmin();
      const values = assignSchema.parse(input);
      const { date, slotId, staffId, note } = values;
      const load = await getSubstitutionContextLoader();
      change((tx) => {
        const context = load(tx, date, date, slotId);
        const current = readSeenSubstitution(context, values);
        if (current?.substituteStaffId === staffId) {
          tx.update(substitutions).set({ note }).where(eq(substitutions.id, current.id)).run();
          return;
        }

        const problem = requestProblem(context, values);
        if (problem) throw new ActionError(problem);
        const blocks = substituteBlocks(withoutLesson(context, values), values, staffId, today());
        if (blocks.length > 0) {
          const { fullName } = personLookup(context.staff)(staffId);
          throw new ActionError(`Không phân được ${fullName}: ${blocks.join("; ")}.`);
        }

        if (current) {
          tx.update(substitutions)
            .set({ substituteStaffId: staffId, note })
            .where(eq(substitutions.id, current.id))
            .run();
          return;
        }
        const slot = context.slots.find((item) => item.id === slotId)!;
        tx.insert(substitutions)
          .values({
            date,
            slotId,
            session: slot.session,
            period: slot.period,
            absentStaffId: slot.staffId,
            substituteStaffId: staffId,
            note,
          })
          .run();
      });
      return undefined;
    },
    { unique: "Người này đã nhận dạy thay tiết khác cùng giờ." },
  );
}

export async function removeSubstitute(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const values = unassignSchema.parse(input);
    const load = await getSubstitutionContextLoader();
    change((tx) => {
      const current = readSeenSubstitution(load(tx, values.date, values.date), values);
      if (!current) throw new StaleError("Tiết này chưa có người dạy thay.");
      tx.delete(substitutions).where(eq(substitutions.id, current.id)).run();
    });
    return undefined;
  });
}
