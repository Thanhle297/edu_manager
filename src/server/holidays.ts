import "server-only";
import { asc } from "drizzle-orm";
import type { DbExecutor } from "@/db/client";
import { schoolHolidays } from "@/db/schema";
import type { Holiday } from "@/domain";

/**
 * Ngày nghỉ của mọi năm học, sớm nhất trước, để truyền vào các hàm của `@/domain`. Đồng bộ nên gọi
 * được trong transaction. Đây không phải thông tin riêng; nơi gọi vẫn tự kiểm tra quyền như thường lệ.
 */
export function loadHolidays(db: DbExecutor): Holiday[] {
  return db
    .select({
      name: schoolHolidays.name,
      fromDate: schoolHolidays.fromDate,
      toDate: schoolHolidays.toDate,
    })
    .from(schoolHolidays)
    .orderBy(asc(schoolHolidays.fromDate), asc(schoolHolidays.id))
    .all();
}
