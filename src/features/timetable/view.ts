/** Chế độ xem trên URL: `?ban=` bản, `?xem=lop|gv|truong`, `?lop=`, `?gv=`. */
import type { TimetableSlot } from "@/domain";

export const VIEW_MODES = { lop: "Theo lớp", gv: "Theo giáo viên", truong: "Toàn trường" } as const;
export type ViewMode = keyof typeof VIEW_MODES;

export interface TimetableViewState {
  mode: ViewMode;
  /** `null` khi chưa có lớp hoặc GV nào. */
  classId: number | null;
  staffId: number | null;
}

export type SearchParams = Record<string, string | string[] | undefined>;

/** Lấy mục có id ghi trên URL; thiếu hoặc không có trong danh sách thì `undefined`. */
export function pickById<T extends { id: number }>(
  items: readonly T[],
  value: string | string[] | undefined,
): T | undefined {
  return items.find((item) => String(item.id) === value);
}

/** Tham số thiếu hoặc sai thì về chế độ theo lớp, lớp và GV đầu danh sách. */
export function parseView(
  params: SearchParams,
  classes: readonly { id: number }[],
  staff: readonly { id: number }[],
): TimetableViewState {
  const { xem } = params;
  return {
    mode: typeof xem === "string" && Object.hasOwn(VIEW_MODES, xem) ? (xem as ViewMode) : "lop",
    classId: (pickById(classes, params.lop) ?? classes[0])?.id ?? null,
    staffId: (pickById(staff, params.gv) ?? staff[0])?.id ?? null,
  };
}

export function viewHref(versionId: number, { mode, classId, staffId }: TimetableViewState): string {
  const params = new URLSearchParams({ ban: String(versionId), xem: mode });
  if (classId !== null) params.set("lop", String(classId));
  if (staffId !== null) params.set("gv", String(staffId));
  return `/thoi-khoa-bieu?${params}`;
}

/** `true` khi tiết hoặc phân công này nằm trong lưới đang xem. */
export function isInView(
  { mode, classId, staffId }: TimetableViewState,
  item: Pick<TimetableSlot, "classId" | "staffId">,
): boolean {
  if (mode === "truong") return true;
  return mode === "lop" ? item.classId === classId : item.staffId === staffId;
}
