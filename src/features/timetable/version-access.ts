/**
 * Đọc và kiểm tra một bản thời khóa biểu trong transaction, dùng chung cho `actions.ts` và
 * `publish-actions.ts`. Không phải Server Action: nơi gọi đã `requireAdmin()`.
 */
import "server-only";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, type DbExecutor } from "@/db/client";
import { semesters, timetableVersions } from "@/db/schema";
import { formatDate, isDateInRange } from "@/domain";
import { ActionError } from "@/lib/action";
import { write } from "@/lib/usage";
import { draftDigest } from "./change";
import type { TimetableSheet } from "./queries";

export type Version = typeof timetableVersions.$inferSelect;

export const CHANGED = "vừa được người khác thay đổi, hãy xem lại.";

/** Bị từ chối vì dữ liệu khác với những gì trang đang hiện: trang được làm mới kèm thông báo. */
export class StaleError extends ActionError {}

export function save<T>(run: (tx: DbExecutor) => T): T {
  try {
    return write(getDb(), run);
  } catch (error) {
    if (error instanceof StaleError) revalidatePath("/thoi-khoa-bieu");
    throw error;
  }
}

export function findVersion(tx: DbExecutor, id: number): Version {
  const version = tx.select().from(timetableVersions).where(eq(timetableVersions.id, id)).get();
  if (!version) throw new StaleError("Bản thời khóa biểu này không còn tồn tại.");
  return version;
}

/** Mọi thao tác sửa một bản đều đi qua đây, để bản đã công bố không bao giờ bị sửa. */
export function findDraft(tx: DbExecutor, id: number): Version {
  const version = findVersion(tx, id);
  if (version.status !== "draft") {
    throw new StaleError("Bản đã công bố chỉ xem được. Hãy nhân bản để sửa.");
  }
  return version;
}

export function assertSeenDraft(sheet: TimetableSheet, expected: string): void {
  if (draftDigest(sheet.version, sheet.slots) !== expected) {
    throw new StaleError(`Bản nháp này ${CHANGED}`);
  }
}

export function assertInSemester(tx: DbExecutor, semesterId: number, date: string): void {
  const semester = tx.select().from(semesters).where(eq(semesters.id, semesterId)).get();
  if (!semester) throw new ActionError("Học kỳ này không còn tồn tại.");
  if (!isDateInRange(date, semester.startDate, semester.endDate)) {
    const message = `Ngày hiệu lực phải nằm trong học kỳ (${formatDate(semester.startDate)} - ${formatDate(semester.endDate)}).`;
    throw new ActionError(message, { effectiveFrom: message });
  }
}
