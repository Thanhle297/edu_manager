import "server-only";
import { asc, desc, and, eq } from "drizzle-orm";

import { getDb } from "@/db/client";
import {
  classes,
  curriculum,
  departments,
  dutyTypes,
  periodTimes,
  schoolHolidays,
  schoolYears,
  semesters,
  subjects,
} from "@/db/schema";
import { requireAdmin } from "@/server/authz";

export type SemesterRow = typeof semesters.$inferSelect;
export type SchoolYearRow = typeof schoolYears.$inferSelect & { semesters: SemesterRow[] };
export type DepartmentRow = typeof departments.$inferSelect;
export type SubjectRow = typeof subjects.$inferSelect;
export type ClassRow = typeof classes.$inferSelect;
export type PeriodTimeRow = typeof periodTimes.$inferSelect;
export type DutyTypeRow = typeof dutyTypes.$inferSelect;
export type HolidayRow = typeof schoolHolidays.$inferSelect;
export type CurriculumCell = { grade: number; subjectId: number; periods: number };

/** Mới nhất trước. */
export async function listSchoolYears(): Promise<SchoolYearRow[]> {
  await requireAdmin();
  const db = getDb();
  const terms = db.select().from(semesters).orderBy(asc(semesters.number)).all();
  return db
    .select()
    .from(schoolYears)
    .orderBy(desc(schoolYears.startDate))
    .all()
    .map((year) => ({ ...year, semesters: terms.filter((term) => term.schoolYearId === year.id) }));
}

export async function listDepartments(): Promise<DepartmentRow[]> {
  await requireAdmin();
  return getDb().select().from(departments).orderBy(asc(departments.name)).all();
}

export async function listSubjects(): Promise<SubjectRow[]> {
  await requireAdmin();
  return getDb().select().from(subjects).orderBy(asc(subjects.id)).all();
}

export async function listClasses(schoolYearId: number): Promise<ClassRow[]> {
  await requireAdmin();
  return getDb()
    .select()
    .from(classes)
    .where(eq(classes.schoolYearId, schoolYearId))
    .orderBy(asc(classes.grade), asc(classes.name))
    .all();
}

export async function listHolidays(schoolYearId: number): Promise<HolidayRow[]> {
  await requireAdmin();
  return getDb()
    .select()
    .from(schoolHolidays)
    .where(eq(schoolHolidays.schoolYearId, schoolYearId))
    .orderBy(asc(schoolHolidays.fromDate))
    .all();
}

export async function listCurriculum(
  schoolYearId: number,
  semesterNumber: number,
): Promise<CurriculumCell[]> {
  await requireAdmin();
  return getDb()
    .select({
      grade: curriculum.grade,
      subjectId: curriculum.subjectId,
      periods: curriculum.periodsPerWeek,
    })
    .from(curriculum)
    .where(
      and(
        eq(curriculum.schoolYearId, schoolYearId),
        eq(curriculum.semesterNumber, semesterNumber),
      ),
    )
    .all();
}

export async function listPeriodTimes(): Promise<PeriodTimeRow[]> {
  await requireAdmin();
  return getDb()
    .select()
    .from(periodTimes)
    .orderBy(asc(periodTimes.startTime), asc(periodTimes.period))
    .all();
}

export async function listDutyTypes(): Promise<DutyTypeRow[]> {
  await requireAdmin();
  return getDb().select().from(dutyTypes).orderBy(asc(dutyTypes.id)).all();
}
