import "server-only";
import { eq } from "drizzle-orm";

import { getDb } from "@/db/client";
import { semesters, timetableVersions } from "@/db/schema";
import { activeVersion, clampToSemester, weekdayOf } from "@/domain";
import { getAssignmentBoard } from "@/features/assignments/queries";
import { getWeekBoard } from "@/features/boarding-duty/queries";
import { getMealReport } from "@/features/boarding-students/queries";
import { getSubstitutionBoard } from "@/features/substitutions/queries";
import type { SelectedSemester } from "@/lib/semester-shared";
import { today } from "@/lib/today";
import { requireAdmin } from "@/server/authz";

/** Một ô trực của hôm nay: một ca tại một phòng cùng loại. */
export interface DutyCell {
  key: string;
  shiftName: string;
  time: string;
  locationName: string;
  /** Người trực, không gồm người đã ghi vắng. */
  people: { id: number; fullName: string; warnings: string[] }[];
}

async function todayDuties(date: string): Promise<DutyCell[]> {
  // Chủ nhật không có lưới trực.
  if (weekdayOf(date) === 8) return [];
  const week = await getWeekBoard(date);
  if (week.holidays[date]) return [];
  return week.shifts.flatMap((shift) =>
    week.locations
      .filter((location) => location.kind === shift.kind)
      .map((location) => ({
        key: `${shift.id}-${location.id}`,
        shiftName: shift.name,
        time: `${shift.startTime}-${shift.endTime}`,
        locationName: location.name,
        people: week.duties
          .filter(
            (duty) =>
              duty.date === date &&
              duty.shiftId === shift.id &&
              duty.locationId === location.id &&
              duty.status !== "absent",
          )
          .map(({ id, fullName, warnings }) => ({ id, fullName, warnings })),
      })),
  );
}

async function semesterSummary(semester: SelectedSemester, now: string) {
  const date = clampToSemester(now, semester);
  const board = await getAssignmentBoard(semester, date);
  const teacherNames = new Map(board.teachers.map((item) => [item.id, item.fullName]));
  const classNames = new Map(board.classes.map((item) => [item.id, item.name]));
  const subjectNames = new Map(board.subjects.map((item) => [item.id, item.name]));
  const balance = (status: "over" | "under") =>
    board.teachers
      .filter((item) => item.active && item.workload.status === status)
      .sort(
        (a, b) =>
          Math.abs(b.workload.weeklyDifference) - Math.abs(a.workload.weeklyDifference),
      )
      .map(({ id, fullName, workload }) => ({ id, fullName, label: workload.statusLabel }));
  const published = getDb()
    .select({ semesterId: timetableVersions.semesterId })
    .from(timetableVersions)
    .where(eq(timetableVersions.status, "published"))
    .all();

  return {
    name: semester.name,
    date,
    hasAssignments: board.assignments.length > 0,
    hasPublished: published.some((item) => item.semesterId === semester.id),
    under: board.coverage.filter((item) => item.status === "under"),
    over: board.coverage.filter((item) => item.status === "over"),
    teachersOver: balance("over"),
    teachersUnder: balance("under"),
    /** Phân công bắt đầu sau ngày đang xét. */
    upcoming: board.assignments
      .filter((item) => item.fromDate !== null && item.fromDate > date)
      .sort((a, b) => a.fromDate!.localeCompare(b.fromDate!))
      .map((item) => ({
        id: item.id,
        fromDate: item.fromDate!,
        className: classNames.get(item.classId) ?? "",
        subjectName: subjectNames.get(item.subjectId) ?? "",
        teacherName: teacherNames.get(item.staffId) ?? "",
      })),
    upcomingGaps: board.changes.filter((item) => item.fromDate > date),
  };
}

/** Việc cần để ý: phần hôm nay theo ngày thực, phần học kỳ theo học kỳ đang chọn. */
export async function getDashboard(semester: SelectedSemester | null) {
  await requireAdmin();
  const now = today();
  const substitution = await getSubstitutionBoard(now, now);
  const db = getDb();

  return {
    today: now,
    holiday: substitution.holidays[0]?.name ?? null,
    /** Có bản TKB đã công bố áp dụng hôm nay hay không. */
    hasTimetableToday:
      activeVersion(
        db.select().from(timetableVersions).all(),
        now,
        db.select().from(semesters).all(),
      ) !== null,
    problemLessons: substitution.rows.filter((row) => row.status !== "covered"),
    duties: await todayDuties(now),
    meals: await getMealReport(now),
    semester: semester && (await semesterSummary(semester, now)),
  };
}

export type Dashboard = Awaited<ReturnType<typeof getDashboard>>;
