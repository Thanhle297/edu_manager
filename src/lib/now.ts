import { SCHOOL_TIME_ZONE } from "@/domain";
import { today } from "./today";

/** Thời điểm theo giờ Việt Nam. */
export interface SchoolMoment {
  /** `YYYY-MM-DD`, giống `today()`. */
  date: string;
  /** `HH:MM` */
  time: string;
}

/** Giờ dùng khi ngày đã bị `E2E_TODAY` cố định mà không đặt `E2E_NOW`. */
const DEFAULT_TEST_TIME = "12:00";

function overriddenTime(): string | null {
  if (process.env.NODE_ENV === "production") return null;
  const { E2E_NOW, E2E_TODAY } = process.env;
  if (E2E_NOW && /^([01]\d|2[0-3]):[0-5]\d$/.test(E2E_NOW)) return E2E_NOW;
  return E2E_TODAY ? DEFAULT_TEST_TIME : null;
}

/**
 * Ngày và giờ hiện tại của trường. Ngoài môi trường chạy thật, ngày ghi đè bằng `E2E_TODAY` và giờ
 * bằng `E2E_NOW` (`HH:MM`); chỉ đặt ngày thì giờ là 12:00 để spec không phụ thuộc giờ chạy. Chỉ dùng
 * ở máy chủ.
 */
export function now(): SchoolMoment {
  const time =
    overriddenTime() ??
    new Intl.DateTimeFormat("en-GB", {
      timeZone: SCHOOL_TIME_ZONE,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date());
  return { date: today(), time };
}
