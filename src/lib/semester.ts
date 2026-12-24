import "server-only";
import { cookies } from "next/headers";
import { listSemesters } from "@/features/auth/queries";
import { pickSemester, SEMESTER_COOKIE, type SelectedSemester } from "./semester-shared";

export type { SelectedSemester } from "./semester-shared";

/**
 * Học kỳ đang chọn ở trang quản trị (bộ chọn trên đầu trang). Chỉ dành cho BGH. Trả `null` khi chưa
 * có học kỳ nào: trang nên hướng dẫn vào `/danh-muc`.
 *
 * @throws lỗi quyền giống `requireAdmin()`
 */
export async function getSelectedSemester(): Promise<SelectedSemester | null> {
  const semesters = await listSemesters();
  return pickSemester(semesters, (await cookies()).get(SEMESTER_COOKIE)?.value);
}
