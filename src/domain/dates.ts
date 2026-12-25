import type { Session, TimeRange } from "./types";

/** Thứ trong tuần theo cách gọi Việt Nam: 2-7 là thứ Hai đến thứ Bảy, 8 là Chủ nhật. */
export type Weekday = 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface DateRange {
  from: string;
  to: string;
}

export const SCHOOL_TIME_ZONE = "Asia/Ho_Chi_Minh";

const DAY_MS = 86_400_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

const WEEKDAY_LABELS: Record<Weekday, string> = {
  2: "Thứ Hai",
  3: "Thứ Ba",
  4: "Thứ Tư",
  5: "Thứ Năm",
  6: "Thứ Sáu",
  7: "Thứ Bảy",
  8: "Chủ nhật",
};

// Mọi phép tính ngày đi qua mốc 0 giờ UTC, nên không phụ thuộc múi giờ của máy.
function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function parseUtc(date: string): number | null {
  const match = DATE_PATTERN.exec(date);
  if (!match) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // Date.UTC tự dồn ngày thừa (30/02 thành 02/03), nên phải đối chiếu lại.
  return fromUtc(ms) === date ? ms : null;
}

function toUtc(date: string): number {
  const ms = parseUtc(date);
  if (ms === null) throw new RangeError(`Ngày không hợp lệ: "${date}" (cần dạng YYYY-MM-DD)`);
  return ms;
}

/** `true` khi chuỗi là một ngày có thật, dạng `YYYY-MM-DD`. */
export function isValidDate(date: string): boolean {
  return parseUtc(date) !== null;
}

/** `true` khi chuỗi là tháng dạng `YYYY-MM`. */
export function isValidMonth(month: string): boolean {
  return MONTH_PATTERN.test(month);
}

/** Đổi một thời điểm thành ngày `YYYY-MM-DD` theo múi giờ của trường. */
export function toLocalDate(instant: Date, timeZone: string = SCHOOL_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    calendar: "gregory",
    numberingSystem: "latn",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year").padStart(4, "0")}-${part("month")}-${part("day")}`;
}

/** Cộng (hoặc trừ) số ngày. */
export function addDays(date: string, days: number): string {
  return fromUtc(toUtc(date) + days * DAY_MS);
}

/** Số ngày từ `from` đến `to`; âm khi `to` đứng trước. */
export function diffDays(from: string, to: string): number {
  return (toUtc(to) - toUtc(from)) / DAY_MS;
}

/** Thứ của một ngày: 2-7, Chủ nhật là 8. */
export function weekdayOf(date: string): Weekday {
  const day = new Date(toUtc(date)).getUTCDay();
  return (day === 0 ? 8 : day + 1) as Weekday;
}

/** Tên đầy đủ của thứ, ví dụ "Thứ Hai", "Chủ nhật". */
export function weekdayLabel(weekday: number): string {
  return WEEKDAY_LABELS[weekday as Weekday] ?? `Thứ ${weekday}`;
}

/** Ngày thứ Hai của tuần chứa `date`. */
export function weekStart(date: string): string {
  return addDays(date, 2 - weekdayOf(date));
}

/** Bảy ngày của tuần chứa `date`, từ thứ Hai đến Chủ nhật. */
export function weekDates(date: string): string[] {
  const monday = weekStart(date);
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

/** Mọi ngày trong khoảng, tính cả hai đầu; rỗng khi `from` sau `to`. */
export function eachDate(from: string, to: string): string[] {
  const length = Math.max(0, diffDays(from, to) + 1);
  return Array.from({ length }, (_, index) => addDays(from, index));
}

/** `true` khi `date` nằm trong khoảng, tính cả hai đầu; `to` null là không có hạn cuối. */
export function isDateInRange(date: string, from: string, to: string | null): boolean {
  return from <= date && (to === null || date <= to);
}

/** Đưa một ngày bất kỳ về trong học kỳ: trước học kỳ thì lấy ngày đầu, sau thì lấy ngày cuối. */
export function clampToSemester(
  date: string,
  { startDate, endDate }: { startDate: string; endDate: string },
): string {
  if (date < startDate) return startDate;
  return date > endDate ? endDate : date;
}

/** Tháng `YYYY-MM` của một ngày. */
export function monthOf(date: string): string {
  return fromUtc(toUtc(date)).slice(0, 7);
}

/** Ngày đầu và ngày cuối của tháng `YYYY-MM`. */
export function monthRange(month: string): DateRange {
  const next = addMonths(month, 1);
  return { from: `${month}-01`, to: addDays(`${next}-01`, -1) };
}

/** Cộng (hoặc trừ) số tháng. */
export function addMonths(month: string, count: number): string {
  const match = MONTH_PATTERN.exec(month);
  if (!match) throw new RangeError(`Tháng không hợp lệ: "${month}" (cần dạng YYYY-MM)`);
  return fromUtc(Date.UTC(Number(match[1]), Number(match[2]) - 1 + count, 1)).slice(0, 7);
}

/** Ngày theo cách viết Việt Nam: `25/12/2026`. */
export function formatDate(date: string): string {
  const [year, month, day] = fromUtc(toUtc(date)).split("-");
  return `${day}/${month}/${year}`;
}

/** Tên buổi, viết thường để ghép vào câu. */
export function sessionLabel(session: Session): string {
  return session === "S" ? "sáng" : "chiều";
}

/** Số phút tính từ 0 giờ của một giờ dạng `HH:MM`. */
export function toMinutes(time: string): number {
  const match = TIME_PATTERN.exec(time);
  if (!match) throw new RangeError(`Giờ không hợp lệ: "${time}" (cần dạng HH:MM)`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** `true` khi hai khoảng giờ chồng nhau; chạm mép (hết 11:00, bắt đầu 11:00) thì không tính. */
export function timesOverlap(a: TimeRange, b: TimeRange): boolean {
  return (
    toMinutes(a.startTime) < toMinutes(b.endTime) && toMinutes(b.startTime) < toMinutes(a.endTime)
  );
}
