/** Phần thuần của việc sửa từng ô: áp dụng tạm trên giao diện, đảo ngược để hoàn tác, diễn đạt. */
import {
  cellKey,
  cellLabel,
  findConflictsByCell,
  findMoveConflicts,
  findSwapConflicts,
  type PlacementConflict,
  type TimetableAssignment,
  type TimetableCell,
  type TimetableData,
  type TimetableSlot,
} from "@/domain";
import type { Lesson, SlotChange } from "./schemas";

export function lessonOf(slot: TimetableSlot): Lesson {
  const { assignmentId, weekday, session, period } = slot;
  return { assignmentId, cell: { weekday, session, period } };
}

export function findLesson(
  slots: readonly TimetableSlot[],
  { assignmentId, cell }: Lesson,
): TimetableSlot | undefined {
  return slots.find(
    (slot) => slot.assignmentId === assignmentId && cellKey(slot) === cellKey(cell),
  );
}

/** Bước ngược lại, cũng là một thay đổi thường nên máy chủ kiểm tra y như mọi thao tác khác. */
export function invertChange(change: SlotChange): SlotChange {
  switch (change.kind) {
    case "place":
      return { kind: "remove", lesson: change.lesson };
    case "remove":
      return { kind: "place", lesson: change.lesson };
    case "move": {
      const { lesson, to } = change;
      return {
        kind: "move",
        lesson: { assignmentId: lesson.assignmentId, cell: to },
        to: lesson.cell,
      };
    }
    case "swap": {
      const { first, second } = change;
      return {
        kind: "swap",
        first: { assignmentId: first.assignmentId, cell: second.cell },
        second: { assignmentId: second.assignmentId, cell: first.cell },
      };
    }
  }
}

/**
 * Kết quả tạm của một thay đổi trong lúc chờ máy chủ. Không còn khớp với `slots` thì trả nguyên
 * `slots`: React chạy lại hàm này trên dữ liệu mới, khi đó thay đổi có thể đã nằm sẵn bên trong.
 */
export function applyChange(
  slots: readonly TimetableSlot[],
  change: SlotChange,
  assignments: readonly TimetableAssignment[],
): readonly TimetableSlot[] {
  if (change.kind === "place") {
    const { assignmentId, cell } = change.lesson;
    const assignment = assignments.find((item) => item.id === assignmentId);
    if (!assignment || findLesson(slots, change.lesson)) return slots;
    const { classId, staffId } = assignment;
    // Id tạm là số âm, không trùng id thật.
    const id = slots.reduce((lowest, slot) => Math.min(lowest, slot.id), 0) - 1;
    return [...slots, { id, assignmentId, classId, staffId, ...cell }];
  }
  if (change.kind === "swap") {
    const first = findLesson(slots, change.first);
    const second = findLesson(slots, change.second);
    if (!first || !second) return slots;
    return slots.map((slot) => {
      if (slot === first) return { ...slot, ...change.second.cell };
      return slot === second ? { ...slot, ...change.first.cell } : slot;
    });
  }
  const found = findLesson(slots, change.lesson);
  if (!found) return slots;
  return change.kind === "remove"
    ? slots.filter((slot) => slot !== found)
    : slots.map((slot) => (slot === found ? { ...slot, ...change.to } : slot));
}

/** Ví dụ "chuyển Toán lớp 6A từ Thứ Hai, tiết 1 buổi sáng sang Thứ Ba, tiết 2 buổi sáng". */
export function describeChange(
  change: SlotChange,
  lessonName: (assignmentId: number) => string,
): string {
  switch (change.kind) {
    case "place":
      return `xếp ${lessonName(change.lesson.assignmentId)} vào ${cellLabel(change.lesson.cell)}`;
    case "remove":
      return `gỡ ${lessonName(change.lesson.assignmentId)} khỏi ${cellLabel(change.lesson.cell)}`;
    case "move":
      return `chuyển ${lessonName(change.lesson.assignmentId)} từ ${cellLabel(change.lesson.cell)} sang ${cellLabel(change.to)}`;
    case "swap":
      return `đổi chỗ ${lessonName(change.first.assignmentId)} (${cellLabel(change.first.cell)}) với ${lessonName(change.second.assignmentId)} (${cellLabel(change.second.cell)})`;
  }
}

/**
 * Dấu nhận biết nội dung một bản nháp mà trang đang hiện. Gửi kèm khi công bố hoặc xóa, để không
 * công bố hay xóa nhầm phần người khác vừa sửa.
 */
export function draftDigest(
  version: { name: string; effectiveFrom: string },
  slots: readonly TimetableSlot[],
): string {
  const lines = slots.map((slot) => `${slot.assignmentId}@${cellKey(slot)}`).sort();
  let hash = 0x811c9dc5;
  for (const char of [version.name, version.effectiveFrom, ...lines].join("\n")) {
    hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193);
  }
  return `${slots.length}-${(hash >>> 0).toString(36)}`;
}

/** Đang chọn một phân công ở khay, hoặc một tiết đã xếp. */
export type Selection =
  | { kind: "assignment"; assignmentId: number }
  | { kind: "slot"; lesson: Lesson };

export const SAME_LESSON = "Hai tiết cùng môn, cùng giáo viên nên không cần đổi chỗ";

const reasonOf = (conflicts: readonly PlacementConflict[]) =>
  conflicts.length === 0 ? null : conflicts.map((item) => item.message).join("; ");

/**
 * Lý do không đưa được mục đang chọn vào từng ô, `null` là được. Ô của chính tiết đang chọn không có
 * trong kết quả. `occupantOf` cho biết tiết đang hiện ở ô đó trong chế độ xem hiện tại.
 */
export function targetReasons(
  data: TimetableData,
  selection: Selection,
  cells: readonly TimetableCell[],
  occupantOf: (cell: TimetableCell) => TimetableSlot | undefined,
): Map<string, string | null> {
  if (selection.kind === "assignment") {
    const conflicts = findConflictsByCell(data, selection.assignmentId, cells);
    return new Map([...conflicts].map(([key, items]) => [key, reasonOf(items)]));
  }
  const reasons = new Map<string, string | null>();
  const selected = findLesson(data.slots, selection.lesson);
  if (!selected) return reasons;
  for (const cell of cells) {
    const occupant = occupantOf(cell);
    if (occupant?.id === selected.id) continue;
    reasons.set(
      cellKey(cell),
      occupant?.assignmentId === selected.assignmentId
        ? SAME_LESSON
        : reasonOf(
            occupant
              ? findSwapConflicts(data, selected.id, occupant.id)
              : findMoveConflicts(data, selected.id, cell),
          ),
    );
  }
  return reasons;
}
