/**
 * Xếp thời khóa biểu mẫu. Thuật toán tất định: cùng đầu vào luôn cho cùng kết quả.
 *
 * Mỗi lượt lấy một tiết chưa xếp, đặt vào ô ít xung đột nhất của lớp đó rồi đẩy các tiết bị đụng
 * (cùng ô của lớp, hoặc GV đang dạy lớp khác) trở lại hàng đợi. Tiết bị đẩy càng nhiều lần thì càng
 * "đắt", nên thuật toán không lặp mãi giữa hai trạng thái.
 */
import type { SchoolSession } from "./schema";

export interface SlotTime {
  weekday: number;
  session: SchoolSession;
  period: number;
}

export interface Lesson {
  assignmentId: number;
  classId: number;
  subjectId: number;
  staffId: number;
  /** Ô cố định (chào cờ, sinh hoạt lớp); không bị đẩy đi. */
  fixed?: SlotTime;
}

export type PlacedLesson = Omit<Lesson, "fixed"> & SlotTime;

const MAX_STEPS = 200_000;
const EJECT_COST = 10;

/** Bộ sinh số giả ngẫu nhiên mulberry32. */
function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const slotKey = (slot: SlotTime) => `${slot.weekday}${slot.session}${slot.period}`;

/**
 * @param lessons mỗi phần tử là một tiết/tuần cần xếp
 * @param slotsByClass các ô được phép dùng của từng lớp
 */
export function buildTimetable(
  lessons: readonly Lesson[],
  slotsByClass: ReadonlyMap<number, readonly SlotTime[]>,
  seed = 2027,
): PlacedLesson[] {
  const random = createRandom(seed);
  const placed: (SlotTime | undefined)[] = lessons.map(() => undefined);
  const ejections = lessons.map(() => 0);
  const byClass = new Map<string, number>();
  const byStaff = new Map<string, number>();

  const place = (index: number, slot: SlotTime) => {
    placed[index] = slot;
    byClass.set(`${slotKey(slot)}:${lessons[index].classId}`, index);
    byStaff.set(`${slotKey(slot)}:${lessons[index].staffId}`, index);
  };
  const remove = (index: number) => {
    const slot = placed[index]!;
    placed[index] = undefined;
    byClass.delete(`${slotKey(slot)}:${lessons[index].classId}`);
    byStaff.delete(`${slotKey(slot)}:${lessons[index].staffId}`);
  };
  const occupantsOf = (index: number, slot: SlotTime): number[] => {
    const sameClass = byClass.get(`${slotKey(slot)}:${lessons[index].classId}`);
    const sameStaff = byStaff.get(`${slotKey(slot)}:${lessons[index].staffId}`);
    return [...new Set([sameClass, sameStaff])].filter((other) => other !== undefined);
  };

  lessons.forEach((lesson, index) => {
    if (!lesson.fixed) return;
    if (occupantsOf(index, lesson.fixed).length > 0) {
      throw new Error(`Hai tiết cố định trùng ô ${slotKey(lesson.fixed)}.`);
    }
    place(index, lesson.fixed);
  });

  // GV nhiều tiết khó xếp nhất nên đặt trước.
  const load = new Map<number, number>();
  for (const { staffId } of lessons) load.set(staffId, (load.get(staffId) ?? 0) + 1);
  const queue = lessons
    .map((_, index) => index)
    .filter((index) => !lessons[index].fixed)
    .sort((a, b) => load.get(lessons[b].staffId)! - load.get(lessons[a].staffId)! || a - b);

  for (let step = 0; queue.length > 0; step++) {
    if (step >= MAX_STEPS) throw new Error(`Không xếp được TKB mẫu, còn ${queue.length} tiết.`);
    const index = queue.shift()!;
    const lesson = lessons[index];

    let best: { slot: SlotTime; ejected: number[] } | undefined;
    let bestCost = Infinity;
    for (const slot of slotsByClass.get(lesson.classId) ?? []) {
      const occupants = occupantsOf(index, slot);
      if (occupants.some((other) => lessons[other].fixed)) continue;
      // Hạn chế dồn nhiều tiết cùng môn của một lớp vào một ngày.
      const sameDay = lessons.filter(
        (other, i) =>
          placed[i]?.weekday === slot.weekday &&
          other.classId === lesson.classId &&
          other.subjectId === lesson.subjectId,
      ).length;
      const cost =
        occupants.reduce((sum, other) => sum + EJECT_COST + ejections[other], 0) +
        sameDay * sameDay * 2 +
        random();
      if (cost < bestCost) {
        bestCost = cost;
        best = { slot, ejected: occupants };
      }
    }
    if (!best) throw new Error(`Lớp ${lesson.classId} không còn ô nào để xếp.`);

    for (const other of best.ejected) {
      remove(other);
      ejections[other]++;
      queue.push(other);
    }
    place(index, best.slot);
  }

  return lessons.map(({ assignmentId, classId, subjectId, staffId }, index) => ({
    assignmentId,
    classId,
    subjectId,
    staffId,
    ...placed[index]!,
  }));
}
