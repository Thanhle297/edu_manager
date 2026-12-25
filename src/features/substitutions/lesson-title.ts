import { formatDate, periodLabel, weekdayLabel, weekdayOf, type Session } from "@/domain";

/** Ví dụ "Thứ Tư 13/01/2027". */
export function dayTitle(date: string): string {
  return `${weekdayLabel(weekdayOf(date))} ${formatDate(date)}`;
}

/** Ví dụ "Thứ Tư 13/01/2027, tiết 2 buổi sáng, lớp 6A". */
export function lessonTitle(lesson: {
  date: string;
  session: Session;
  period: number;
  className: string;
}): string {
  return `${dayTitle(lesson.date)}, ${periodLabel(lesson.session, lesson.period)}, lớp ${lesson.className}`;
}
