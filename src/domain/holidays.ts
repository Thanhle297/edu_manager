import { eachDate, isDateInRange, weekdayOf } from "./dates";
import type { Holiday } from "./types";

/** Ngày nghỉ của trường phủ ngày `date`; null là ngày thường. */
export function holidayOn<H extends Holiday>(date: string, holidays: readonly H[]): H | null {
  return holidays.find((holiday) => isDateInRange(date, holiday.fromDate, holiday.toDate)) ?? null;
}

export function isHoliday(date: string, holidays: readonly Holiday[]): boolean {
  return holidayOn(date, holidays) !== null;
}

/** Các ngày dạy trong khoảng, tính cả hai đầu: thứ Hai đến thứ Bảy, trừ ngày nghỉ. */
export function teachingDates(from: string, to: string, holidays: readonly Holiday[]): string[] {
  return eachDate(from, to).filter((date) => weekdayOf(date) !== 8 && !isHoliday(date, holidays));
}

/** Số ngày dạy trong khoảng, xem `teachingDates`. */
export function teachingDays(from: string, to: string, holidays: readonly Holiday[]): number {
  return teachingDates(from, to, holidays).length;
}
