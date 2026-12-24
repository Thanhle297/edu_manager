import "server-only";
import { TRIGGER_CODES, type TriggerCode } from "./triggers";

function sqliteError(error: unknown): { code: string; message: string } | null {
  // Drizzle có thể bọc lỗi gốc của better-sqlite3 trong `cause`.
  for (let current = error; current instanceof Error; current = current.cause) {
    if ("code" in current && String(current.code).startsWith("SQLITE_")) {
      return { code: String(current.code), message: current.message };
    }
  }
  return null;
}

/** Ghi trùng một ràng buộc duy nhất (trùng tiết, trùng mã...). */
export function isUniqueViolation(error: unknown): boolean {
  return sqliteError(error)?.code === "SQLITE_CONSTRAINT_UNIQUE";
}

/** Xóa mục đang được dùng, hoặc trỏ tới mục không tồn tại. */
export function isForeignKeyViolation(error: unknown): boolean {
  // ON DELETE RESTRICT báo mã SQLITE_CONSTRAINT_TRIGGER, nên phải dựa vào nội dung lỗi.
  return sqliteError(error)?.message.includes("FOREIGN KEY constraint failed") ?? false;
}

/** Giá trị không qua được CHECK (sai định dạng ngày, khối, số tiết...). */
export function isCheckViolation(error: unknown): boolean {
  return sqliteError(error)?.code === "SQLITE_CONSTRAINT_CHECK";
}

/** Mã của ràng buộc viết bằng trigger bị vi phạm (xem `TRIGGER_CODES`), hoặc `null`. */
export function triggerViolation(error: unknown): TriggerCode | null {
  const found = sqliteError(error);
  if (found?.code !== "SQLITE_CONSTRAINT_TRIGGER") return null;
  return TRIGGER_CODES.find((code) => found.message === `edu:${code}`) ?? null;
}
