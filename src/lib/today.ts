import { isValidDate, toLocalDate } from "@/domain";

/**
 * Ngày hôm nay (`YYYY-MM-DD`) theo giờ Việt Nam. Ngoài môi trường chạy thật, biến `E2E_TODAY` ghi đè
 * được để spec cố định ngày. Chỉ dùng ở máy chủ.
 */
export function today(): string {
  const override = process.env.NODE_ENV === "production" ? undefined : process.env.E2E_TODAY;
  if (override && isValidDate(override)) return override;
  return toLocalDate(new Date());
}
