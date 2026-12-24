import type { AttendanceStatus } from "@/domain";

const ALL: readonly AttendanceStatus[] = ["present", "excused", "unexcused"];
const ADVANCE: readonly AttendanceStatus[] = ["present", "excused"];

/** Ngày tương lai chỉ được báo vắng trước (có phép) hoặc hủy báo vắng. */
export function allowedStatuses(date: string, today: string): readonly AttendanceStatus[] {
  return date > today ? ADVANCE : ALL;
}

/** BGH sửa được mọi ngày; GV chỉ hôm nay và các ngày sau. */
export function canEditDate(role: "admin" | "staff", date: string, today: string): boolean {
  return role === "admin" || date >= today;
}

/** Chạm để đổi vòng trong các trạng thái được phép. */
export function nextStatus(
  status: AttendanceStatus,
  allowed: readonly AttendanceStatus[],
): AttendanceStatus {
  // Trạng thái cũ không còn được phép (indexOf = -1) thì quay về đầu vòng.
  return allowed[(allowed.indexOf(status) + 1) % allowed.length];
}
