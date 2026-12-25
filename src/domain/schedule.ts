import { groupBy } from "./collections";
import { isDateInRange, sessionLabel, timesOverlap, weekdayOf } from "./dates";
import { isHoliday } from "./holidays";
import { activeVersion } from "./timetable";
import type {
  Holiday,
  Leave,
  PeriodTime,
  SemesterRange,
  Session,
  TimeRange,
  TimetableVersion,
  VersionedSlot,
} from "./types";

/** Các bản TKB và ô của chúng; có thể gồm nhiều bản, nhiều học kỳ. */
export interface ScheduleData<S extends VersionedSlot = VersionedSlot> {
  semesters: readonly SemesterRange[];
  versions: readonly TimetableVersion[];
  slots: readonly S[];
  /** Ngày nghỉ của trường; phải phủ hết các ngày được xét. */
  holidays: readonly Holiday[];
}

export interface Schedule<S extends VersionedSlot> {
  /** Bản TKB áp dụng cho ngày đó, kể cả khi hôm đó trường nghỉ. */
  versionOn(date: string): TimetableVersion | null;
  /** Các tiết diễn ra trong ngày đó theo bản TKB áp dụng; rỗng vào ngày nghỉ của trường. */
  slotsOn(date: string): readonly S[];
}

/** Dựng sẵn chỉ mục để tra tiết dạy theo ngày, tự chọn đúng bản TKB của từng ngày. */
export function createSchedule<S extends VersionedSlot>(data: ScheduleData<S>): Schedule<S> {
  const slotsByDay = groupBy(data.slots, (slot) => `${slot.versionId}-${slot.weekday}`);
  const versions = new Map<string, TimetableVersion | null>();

  const versionOn = (date: string) => {
    const known = versions.get(date);
    if (known !== undefined) return known;
    const version = activeVersion(data.versions, date, data.semesters);
    versions.set(date, version);
    return version;
  };

  return {
    versionOn,
    slotsOn(date) {
      if (isHoliday(date, data.holidays)) return [];
      const version = versionOn(date);
      return (version && slotsByDay.get(`${version.id}-${weekdayOf(date)}`)) ?? [];
    },
  };
}

/** `true` khi đơn nghỉ phủ buổi đó của ngày đó. */
export function leaveCovers(leave: Leave, date: string, session: Session): boolean {
  return (
    isDateInRange(date, leave.fromDate, leave.toDate) &&
    (leave.session === null || leave.session === session)
  );
}

// Ca trực không gắn với buổi nào, nên quy ước buổi sáng hết lúc 12:00.
const HALF_DAYS: Record<Session, TimeRange> = {
  S: { startTime: "00:00", endTime: "12:00" },
  C: { startTime: "12:00", endTime: "23:59" },
};

/**
 * `true` khi đơn nghỉ phủ (một phần) ca trực. Buổi sáng tính đến 12:00, buổi chiều từ 12:00;
 * ca vắt qua 12:00 thì nghỉ buổi nào cũng bị ảnh hưởng.
 */
export function leaveCoversShift(leave: Leave, date: string, shift: TimeRange): boolean {
  return (
    isDateInRange(date, leave.fromDate, leave.toDate) &&
    (leave.session === null || timesOverlap(HALF_DAYS[leave.session], shift))
  );
}

/** Tra giờ bắt đầu và kết thúc của một tiết. */
export function periodTimeLookup(
  periodTimes: readonly PeriodTime[],
): (session: Session, period: number) => PeriodTime | null {
  const times = new Map(periodTimes.map((time) => [`${time.session}-${time.period}`, time]));
  return (session, period) => times.get(`${session}-${period}`) ?? null;
}

/** Tên tiết trong ngày, ví dụ "tiết 3 buổi sáng". */
export function periodLabel(session: Session, period: number): string {
  return `tiết ${period} buổi ${sessionLabel(session)}`;
}

/**
 * Tiết đã diễn ra: qua ngày, hoặc trong hôm nay mà đã hết giờ. Tiết hôm nay chưa khai báo khung giờ
 * thì coi như chưa diễn ra. Không xét ngày nghỉ của trường.
 */
export function hasEnded(
  periodTimes: readonly PeriodTime[],
  { date, session, period }: { date: string; session: Session; period: number },
  /** Ngày `YYYY-MM-DD` và giờ `HH:MM` hiện tại của trường. */
  now: { date: string; time: string },
): boolean {
  if (date !== now.date) return date < now.date;
  const time = periodTimeLookup(periodTimes)(session, period);
  return time !== null && time.endTime <= now.time;
}
