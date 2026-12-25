/** Đọc tham số của từng route, lấy dữ liệu qua truy vấn sẵn có rồi dựng mô tả báo cáo. */
import "server-only";

import { clampToSemester, diffDays } from "@/domain";
import { getAssignmentBoard } from "@/features/assignments/queries";
import { listSemesters } from "@/features/auth/queries";
import { getPayReport } from "@/features/boarding-duty/queries";
import { getMealReport } from "@/features/boarding-students/queries";
import { getSubstitutionBoard } from "@/features/substitutions/queries";
import { getTimetable } from "@/features/timetable/queries";
import { isSupportedDate, isSupportedMonth } from "@/lib/dates-input";
import { today } from "@/lib/today";
import { requireAdmin } from "@/server/authz";

import {
  assignmentReport,
  dutyPayReport,
  mealReport,
  substitutionReport,
  timetableReport,
  workloadReport,
} from "./reports";
import { ExportError } from "./response";

/** Khoảng dài nhất của báo cáo dạy thay. */
const MAX_DAYS = 366;

function readId(params: URLSearchParams, name: string): number {
  const value = params.get(name) ?? "";
  if (!/^[1-9]\d{0,8}$/.test(value)) throw new ExportError(`Tham số ${name} thiếu hoặc không đúng.`);
  return Number(value);
}

function readDate(params: URLSearchParams, name: string): string {
  const value = params.get(name);
  if (!isSupportedDate(value)) {
    throw new ExportError(`Tham số ${name} thiếu hoặc không phải ngày dạng YYYY-MM-DD.`);
  }
  return value;
}

async function findSemester(id: number) {
  const semester = (await listSemesters()).find((item) => item.id === id);
  if (!semester) throw new ExportError("Không tìm thấy học kỳ.", 404);
  return semester;
}

async function semesterBoard(params: URLSearchParams) {
  const semester = await findSemester(readId(params, "semesterId"));
  // Ngày đang xem trên trang phân công; không gửi thì lấy hôm nay.
  const date = params.has("ngay") ? readDate(params, "ngay") : today();
  const board = await getAssignmentBoard(semester, clampToSemester(date, semester));
  return { semester, board };
}

export async function loadAssignmentReport(params: URLSearchParams) {
  await requireAdmin();
  const { semester, board } = await semesterBoard(params);
  return assignmentReport(semester, board);
}

export async function loadWorkloadReport(params: URLSearchParams) {
  await requireAdmin();
  const { semester, board } = await semesterBoard(params);
  return workloadReport(semester, board);
}

export async function loadTimetableReport(params: URLSearchParams) {
  await requireAdmin();
  const versionId = readId(params, "versionId");
  const view = params.get("view");
  if (view !== "lop" && view !== "gv") throw new ExportError("Tham số view phải là lop hoặc gv.");
  const sheet = await getTimetable(versionId);
  if (!sheet) throw new ExportError("Không tìm thấy bản thời khóa biểu.", 404);
  return timetableReport(await findSemester(sheet.version.semesterId), sheet, view);
}

export async function loadSubstitutionReport(params: URLSearchParams) {
  await requireAdmin();
  const from = readDate(params, "from");
  const to = readDate(params, "to");
  if (from > to) throw new ExportError("Ngày bắt đầu phải không sau ngày kết thúc.");
  if (diffDays(from, to) >= MAX_DAYS) {
    throw new ExportError("Mỗi lần chỉ xuất được tối đa một năm.");
  }
  return substitutionReport(await getSubstitutionBoard(from, to));
}

export async function loadDutyPayReport(params: URLSearchParams) {
  await requireAdmin();
  const month = params.get("month");
  if (!isSupportedMonth(month)) {
    throw new ExportError("Tham số month thiếu hoặc không phải tháng dạng YYYY-MM.");
  }
  return dutyPayReport(await getPayReport(month));
}

export async function loadMealReport(params: URLSearchParams) {
  await requireAdmin();
  return mealReport(await getMealReport(readDate(params, "date")));
}
