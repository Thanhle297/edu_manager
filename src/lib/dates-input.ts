/** Kiểm tra ngày, tháng do người dùng nhập hoặc đọc từ URL, dùng được ở cả máy chủ lẫn trình duyệt. */
import { isValidDate, isValidMonth } from "@/domain";

/** Chỉ nhận năm 2000-2100, để phép cộng ngày, tháng không ra ngoài khoảng hỗ trợ. */
export function inSupportedYears(value: string): boolean {
  const year = Number(value.slice(0, 4));
  return year >= 2000 && year <= 2100;
}

/** `true` khi là một ngày có thật dạng `YYYY-MM-DD` trong khoảng hỗ trợ. */
export function isSupportedDate(value: unknown): value is string {
  return typeof value === "string" && isValidDate(value) && inSupportedYears(value);
}

/** `true` khi là tháng dạng `YYYY-MM` trong khoảng hỗ trợ. */
export function isSupportedMonth(value: unknown): value is string {
  return typeof value === "string" && isValidMonth(value) && inSupportedYears(value);
}
