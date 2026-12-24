/**
 * Phần dùng chung của `actions.ts` danh mục và nhân sự. Chỉ import kiểu từ `@/db`: nơi gọi truyền kết
 * nối vào.
 */
import { count, type SQL } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { revalidatePath } from "next/cache";

import type { Db, DbExecutor } from "@/db/client";
import { ActionError } from "@/lib/action";

/** Kiểm tra rồi ghi trong một transaction `immediate`. Gọi sau khi đã `requireAdmin()`. */
export function write<T>(db: Db, run: (tx: DbExecutor) => T): T {
  const result = db.transaction(run, { behavior: "immediate" });
  // Bộ chọn học kỳ ở layout cũng đọc các bảng này.
  revalidatePath("/", "layout");
  return result;
}

export function countRows(tx: DbExecutor, table: SQLiteTable, where: SQL | undefined): number {
  return tx.select({ total: count() }).from(table).where(where).get()!.total;
}

/** Chưa ghi gì, hỏi lại người dùng; biểu mẫu gửi lại kèm `confirmed: true` nếu đồng ý. */
export function confirmation(message: string): ActionError {
  return new ActionError(message, { confirm: message });
}

export type Usage = [count: number, what: string];

export function describeUsage(uses: readonly Usage[]): string {
  return uses
    .filter(([count]) => count > 0)
    .map(([count, what]) => `${count} ${what}`)
    .join(", ");
}

export function assertUnused(label: string, uses: readonly Usage[]): void {
  const found = describeUsage(uses);
  if (found) throw new ActionError(`${label} đang có ${found}, không xóa được.`);
}
