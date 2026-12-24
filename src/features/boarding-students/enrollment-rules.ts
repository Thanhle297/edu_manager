import { addDays, effectiveEnrollments, formatDate, type BoardingEnrollment } from "@/domain";

export interface Period {
  fromDate: string;
  toDate: string | null;
}

export interface ExistingPeriod extends Period {
  id: number;
}

export type EnrollmentPlan =
  /** `replace`: đăng ký cùng ngày bắt đầu được cập nhật tại chỗ thay vì thêm bản mới. */
  | { ok: true; close: { id: number; toDate: string }[]; replace: number | null }
  | { ok: false; reason: string };

const overlaps = (a: Period, b: Period) =>
  (b.toDate === null || a.fromDate <= b.toDate) && (a.toDate === null || b.fromDate <= a.toDate);

const describe = ({ fromDate, toDate }: Period) =>
  toDate === null
    ? `từ ${formatDate(fromDate)} (chưa có ngày kết thúc)`
    : `từ ${formatDate(fromDate)} đến ${formatDate(toDate)}`;

/**
 * Xét đăng ký mới hoặc đăng ký đang sửa với các đăng ký khác của cùng học sinh. Chỉ khi thêm mới mà
 * bản mới phủ hết phần còn lại của bản cũ (hoặc bản cũ đang mở bắt đầu trước đó) thì bản cũ được
 * đóng vào hôm trước, hoặc được cập nhật nếu bắt đầu cùng ngày. Mọi kiểu chồng khác bị từ chối.
 */
export function planEnrollment(
  existing: readonly ExistingPeriod[],
  next: Period,
  editingId: number | null = null,
): EnrollmentPlan {
  const close: { id: number; toDate: string }[] = [];
  let replace: number | null = null;
  for (const item of existing) {
    if (item.id === editingId || !overlaps(item, next)) continue;
    if (editingId === null) {
      const coversRest =
        next.toDate === null || (item.toDate !== null && next.toDate >= item.toDate);
      if (item.fromDate < next.fromDate && (coversRest || item.toDate === null)) {
        close.push({ id: item.id, toDate: addDays(next.fromDate, -1) });
        continue;
      }
      if (item.fromDate === next.fromDate && coversRest && replace === null) {
        replace = item.id;
        continue;
      }
    }
    return {
      ok: false,
      reason: `Bị chồng ngày với đăng ký ${describe(item)}. Hãy đổi ngày, hoặc sửa đăng ký đó trước.`,
    };
  }
  return { ok: true, close, replace };
}

export interface RoomEnrollment extends BoardingEnrollment {
  sleepLocationId: number | null;
}

export interface RoomOverflow {
  locationId: number;
  name: string;
  capacity: number;
  count: number;
  date: string;
}

/**
 * Phòng vượt sức chứa trong một tuần kể từ `from` và kể từ mỗi ngày có đăng ký mới bắt đầu sau đó.
 * Mỗi phòng trả về ngày đông nhất. Chỉ để cảnh báo, không chặn.
 */
export function roomOverflows(
  from: string,
  enrollments: readonly RoomEnrollment[],
  activeStudentIds: ReadonlySet<number>,
  locations: readonly { id: number; name: string; capacity: number }[],
): RoomOverflow[] {
  const starts = [from, ...enrollments.map((item) => item.fromDate).filter((day) => day > from)];
  const dates = new Set(
    starts.flatMap((start) => Array.from({ length: 7 }, (_, index) => addDays(start, index))),
  );
  const worst = new Map<number, { count: number; date: string }>();
  for (const date of [...dates].sort()) {
    const counts = new Map<number, number>();
    for (const item of effectiveEnrollments(date, enrollments).values()) {
      if (!activeStudentIds.has(item.studentId)) continue;
      for (const room of [item.mealLocationId, item.sleepLocationId]) {
        if (room !== null) counts.set(room, (counts.get(room) ?? 0) + 1);
      }
    }
    for (const [room, count] of counts) {
      if (count > (worst.get(room)?.count ?? 0)) worst.set(room, { count, date });
    }
  }
  return locations.flatMap(({ id, name, capacity }) => {
    const peak = worst.get(id);
    return peak && peak.count > capacity ? [{ locationId: id, name, capacity, ...peak }] : [];
  });
}

export function overflowMessage({ name, count, capacity, date }: RoomOverflow): string {
  return `${name} vượt sức chứa: ${count}/${capacity} học sinh (ngày ${formatDate(date)}).`;
}
