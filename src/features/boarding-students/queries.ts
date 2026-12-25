import { and, asc, eq, inArray } from "drizzle-orm";

import { getDb } from "@/db/client";
import {
  boardingAttendance,
  boardingEnrollments,
  boardingLocations,
  classes,
  students,
  user,
} from "@/db/schema";
import {
  compareVietnameseNames,
  effectiveEnrollments,
  formatDate,
  holidayOn,
  mealCounts,
  SCHOOL_TIME_ZONE,
  toLocalDate,
  type AttendanceStatus,
  type MealCounts,
} from "@/domain";
import { getSelectedSemester } from "@/lib/semester";
import { today } from "@/lib/today";
import { requireAdmin, requireStaff, visibleStudentIds } from "@/server/authz";
import { loadHolidays } from "@/server/holidays";

import { allowedStatuses, canEditDate } from "./attendance-rules";
import { overflowMessage, roomOverflows } from "./enrollment-rules";
import { buildTemplate } from "./xlsx";

const listClassRows = (schoolYearId?: number) =>
  getDb()
    .select({ id: classes.id, name: classes.name, schoolYearId: classes.schoolYearId })
    .from(classes)
    .where(schoolYearId === undefined ? undefined : eq(classes.schoolYearId, schoolYearId))
    .orderBy(asc(classes.grade), asc(classes.name))
    .all();

const listLocationRows = () =>
  getDb().select().from(boardingLocations).orderBy(asc(boardingLocations.name)).all();

export interface Option {
  id: number;
  name: string;
}
export interface RoomOption extends Option {
  kind: "an" | "ngu";
}

export interface StudentRow {
  id: number;
  code: string;
  fullName: string;
  classId: number;
  className: string;
  active: boolean;
  /** Đăng ký đang hiệu lực hôm nay; null là không ở bán trú. */
  boarding: { mealRoom: string | null; sleepRoom: string | null; dietNote: string | null } | null;
}

/** Bản mới nhất phủ ngày `date`, không xét thứ. */
function coveringEnrollments<E extends { studentId: number; id: number; fromDate: string; toDate: string | null }>(
  date: string,
  rows: E[],
): Map<number, E> {
  const result = new Map<number, E>();
  const sorted = [...rows].sort((a, b) => a.fromDate.localeCompare(b.fromDate) || a.id - b.id);
  for (const row of sorted) {
    if (row.fromDate <= date && (row.toDate === null || row.toDate >= date)) {
      result.set(row.studentId, row);
    }
  }
  return result;
}

/** `null` khi chưa có học kỳ nào. */
export async function getStudentList() {
  await requireAdmin();
  const semester = await getSelectedSemester();
  if (!semester) return null;
  const classRows = listClassRows(semester.schoolYearId);
  const classNames = new Map(classRows.map((item) => [item.id, item.name]));
  const locations = listLocationRows();
  const roomNames = new Map(locations.map((item) => [item.id, item.name]));
  // Không chọn ngày sinh và điện thoại: danh sách không hiển thị chúng.
  const rows = getDb()
    .select({
      id: students.id,
      code: students.code,
      fullName: students.fullName,
      classId: students.classId,
      active: students.active,
    })
    .from(students)
    .all();
  const enrollments = getDb().select().from(boardingEnrollments).all();
  const date = today();
  const current = coveringEnrollments(date, enrollments);
  const activeIds = new Set(rows.filter((row) => row.active).map((row) => row.id));

  const list: StudentRow[] = rows
    .filter((row) => classNames.has(row.classId))
    .map((row) => {
      const enrollment = current.get(row.id);
      return {
        ...row,
        className: classNames.get(row.classId)!,
        boarding: enrollment
          ? {
              mealRoom: roomNames.get(enrollment.mealLocationId ?? -1) ?? null,
              sleepRoom: roomNames.get(enrollment.sleepLocationId ?? -1) ?? null,
              dietNote: enrollment.dietNote,
            }
          : null,
      };
    })
    .sort(
      (a, b) =>
        a.className.localeCompare(b.className, "vi") ||
        compareVietnameseNames(a.fullName, b.fullName),
    );

  return {
    today: date,
    students: list,
    classes: classRows.map(({ id, name }) => ({ id, name })),
    warnings: roomOverflows(date, enrollments, activeIds, locations).map(overflowMessage),
  };
}

export type StudentList = NonNullable<Awaited<ReturnType<typeof getStudentList>>>;

export async function getStudentDetail(studentId: number) {
  await requireAdmin();
  const student = getDb().select().from(students).where(eq(students.id, studentId)).get();
  if (!student) return null;
  const own = getDb().select().from(classes).where(eq(classes.id, student.classId)).get()!;
  const locations = listLocationRows();
  const history = getDb()
    .select()
    .from(boardingEnrollments)
    .where(eq(boardingEnrollments.studentId, studentId))
    .all()
    .sort((a, b) => b.fromDate.localeCompare(a.fromDate) || b.id - a.id);
  const hasAttendance =
    getDb()
      .select({ id: boardingAttendance.id })
      .from(boardingAttendance)
      .where(eq(boardingAttendance.studentId, studentId))
      .get() !== undefined;
  return {
    today: today(),
    student,
    className: own.name,
    classes: listClassRows(own.schoolYearId).map(({ id, name }) => ({ id, name })),
    locations: locations.map(({ id, name, kind }) => ({ id, name, kind })),
    enrollments: history,
    hasAttendance,
  };
}

export type StudentDetail = NonNullable<Awaited<ReturnType<typeof getStudentDetail>>>;

/** Một dòng điểm danh. Trang GV chỉ được nhận đúng các trường này. */
export interface AttendanceStudent {
  id: number;
  fullName: string;
  className: string;
  mealRoom: string | null;
  sleepRoom: string | null;
  dietNote: string | null;
  /** null là chưa ai điểm danh. */
  status: AttendanceStatus | null;
  version: number | null;
}

export interface AttendanceBoardData {
  date: string;
  today: string;
  /** Tên ngày nghỉ của trường; khác null thì không có danh sách và không lưu được. */
  holiday: string | null;
  editable: boolean;
  allowed: AttendanceStatus[];
  students: AttendanceStudent[];
  /** `at` là giờ và ngày theo giờ Việt Nam; null với bản ghi cũ chưa lưu giờ. */
  lastSaved: { by: string; at: string | null } | null;
}

function formatSavedAt(at: Date): string {
  const time = new Intl.DateTimeFormat("vi-VN", {
    timeZone: SCHOOL_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);
  return `${time} ${formatDate(toLocalDate(at))}`;
}

function buildBoard(date: string, role: "admin" | "staff", only: Set<number> | null): AttendanceBoardData {
  const now = today();
  const holiday = holidayOn(date, loadHolidays(getDb()));
  if (holiday) {
    return {
      date,
      today: now,
      holiday: holiday.name,
      editable: false,
      allowed: [],
      lastSaved: null,
      students: [],
    };
  }
  const enrollments = effectiveEnrollments(date, getDb().select().from(boardingEnrollments).all());
  const classNames = new Map(listClassRows().map((item) => [item.id, item.name]));
  const roomNames = new Map(listLocationRows().map((item) => [item.id, item.name]));
  const rows = getDb()
    .select({ id: students.id, fullName: students.fullName, classId: students.classId })
    .from(students)
    // Ngày đã qua vẫn tính em đã nghỉ học sau đó (đăng ký của em đã đóng từ lúc cho nghỉ).
    .where(date < now ? undefined : eq(students.active, true))
    .all()
    .filter((row) => enrollments.has(row.id) && (only === null || only.has(row.id)));

  const ids = rows.map((row) => row.id);
  const records = getDb()
    .select({
      id: boardingAttendance.id,
      studentId: boardingAttendance.studentId,
      status: boardingAttendance.status,
      by: user.name,
      at: boardingAttendance.updatedAt,
    })
    .from(boardingAttendance)
    .innerJoin(user, eq(user.id, boardingAttendance.markedBy))
    .where(and(eq(boardingAttendance.date, date), inArray(boardingAttendance.studentId, ids)))
    .all();
  const recordOf = new Map(records.map((record) => [record.studentId, record]));
  // Mỗi lần lưu tạo bản ghi mới với id tăng dần, nên id lớn nhất là lần lưu cuối.
  const last = records.reduce<(typeof records)[number] | null>(
    (best, record) => (!best || record.id > best.id ? record : best),
    null,
  );

  return {
    date,
    today: now,
    holiday: null,
    editable: canEditDate(role, date, now),
    allowed: [...allowedStatuses(date, now)],
    lastSaved: last ? { by: last.by, at: last.at ? formatSavedAt(last.at) : null } : null,
    students: rows
      .map((row) => {
        const enrollment = enrollments.get(row.id)!;
        const record = recordOf.get(row.id);
        return {
          id: row.id,
          fullName: row.fullName,
          className: classNames.get(row.classId) ?? "",
          mealRoom: roomNames.get(enrollment.mealLocationId ?? -1) ?? null,
          sleepRoom: roomNames.get(enrollment.sleepLocationId ?? -1) ?? null,
          dietNote: enrollment.dietNote,
          status: record?.status ?? null,
          version: record?.id ?? null,
        };
      })
      .sort(
        (a, b) =>
          a.className.localeCompare(b.className, "vi") ||
          compareVietnameseNames(a.fullName, b.fullName),
      ),
  };
}

export async function getAdminAttendance(date: string) {
  await requireAdmin();
  return buildBoard(date, "admin", null);
}

export async function getStaffAttendance(date: string) {
  const { staffId } = await requireStaff();
  const visible = new Set(visibleStudentIds(staffId, date));
  return { ...buildBoard(date, "staff", visible), hasScope: visible.size > 0 };
}

/**
 * Suất ăn của một ngày. Trang điểm danh, xuất Excel và tổng quan đều phải dùng hàm này để không tính
 * khác nhau: ngày đã qua vẫn tính em đã nghỉ học sau đó, theo các đăng ký đã đóng.
 */
export async function getMealReport(date: string): Promise<MealCounts> {
  await requireAdmin();
  const past = date < today();
  return mealCounts(date, {
    students: getDb()
      .select({
        id: students.id,
        fullName: students.fullName,
        classId: students.classId,
        active: students.active,
      })
      .from(students)
      .all()
      .map((student) => ({ ...student, active: past || student.active })),
    enrollments: getDb().select().from(boardingEnrollments).all(),
    attendance: getDb()
      .select()
      .from(boardingAttendance)
      .where(eq(boardingAttendance.date, date))
      .all(),
    classes: listClassRows(),
    locations: listLocationRows(),
    holidays: loadHolidays(getDb()),
  });
}

/** File Excel mẫu, kèm tên lớp và phòng hiện có. */
export async function getTemplate(): Promise<Buffer> {
  await requireAdmin();
  const semester = await getSelectedSemester();
  return buildTemplate(
    semester ? listClassRows(semester.schoolYearId).map((item) => item.name) : [],
    listLocationRows().map((item) => `${item.name} (${item.kind === "an" ? "ăn" : "ngủ"})`),
  );
}
