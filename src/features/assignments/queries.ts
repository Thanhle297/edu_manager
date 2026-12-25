import "server-only";
import { and, asc, eq } from "drizzle-orm";

import { getDb } from "@/db/client";
import {
  classes,
  curriculum,
  departments,
  dutyTypes,
  semesters,
  staff,
  staffDuties,
  staffQuotaOverrides,
  staffSubjects,
  subjects,
  teachingAssignments,
} from "@/db/schema";
import {
  checkCurriculumCoverage,
  compareVietnameseNames,
  computeSchoolWorkloads,
  coverageChanges,
  type CoverageChange,
  type CoverageItem,
  type StaffWorkload,
} from "@/domain";
import type { SelectedSemester } from "@/lib/semester-shared";
import { today } from "@/lib/today";
import { requireAdmin } from "@/server/authz";
import { loadHolidays } from "@/server/holidays";
import type { AssignmentRow } from "./board";

export interface TeacherRow {
  id: number;
  fullName: string;
  active: boolean;
  departmentId: number | null;
  departmentName: string | null;
  subjectIds: number[];
  workload: StaffWorkload;
}

export interface AssignmentBoard {
  semester: { id: number; number: number; name: string; startDate: string; endDate: string };
  /** Ngày đang xem, luôn nằm trong học kỳ. */
  date: string;
  today: string;
  classes: { id: number; name: string; grade: number }[];
  subjects: { id: number; name: string; shortName: string }[];
  /** Chương trình của học kỳ đang chọn. */
  curriculum: { grade: number; subjectId: number; periodsPerWeek: number }[];
  /** Mọi phân công của học kỳ, kể cả đã kết thúc và chưa bắt đầu. */
  assignments: AssignmentRow[];
  /** GV đang hoạt động hoặc có phân công trong học kỳ, xếp theo tên. */
  teachers: TeacherRow[];
  coverage: CoverageItem[];
  changes: CoverageChange[];
  /** Học kỳ 2 của năm học có học kỳ 1 thì chép được phân công sang. */
  canCopy: boolean;
}

const byName = new Intl.Collator("vi", { numeric: true });

export async function getAssignmentBoard(
  selected: SelectedSemester,
  date: string,
): Promise<AssignmentBoard> {
  await requireAdmin();
  const db = getDb();
  const semester = db.select().from(semesters).where(eq(semesters.id, selected.id)).get()!;
  const classRows = db
    .select({
      id: classes.id,
      name: classes.name,
      grade: classes.grade,
      schoolYearId: classes.schoolYearId,
    })
    .from(classes)
    .where(eq(classes.schoolYearId, semester.schoolYearId))
    .all()
    .sort((a, b) => a.grade - b.grade || byName.compare(a.name, b.name));
  const subjectRows = db
    .select({ id: subjects.id, name: subjects.name, shortName: subjects.shortName })
    .from(subjects)
    .orderBy(asc(subjects.id))
    .all();
  const curriculumRows = db
    .select({
      schoolYearId: curriculum.schoolYearId,
      grade: curriculum.grade,
      subjectId: curriculum.subjectId,
      semesterNumber: curriculum.semesterNumber,
      periodsPerWeek: curriculum.periodsPerWeek,
    })
    .from(curriculum)
    .where(
      and(
        eq(curriculum.schoolYearId, semester.schoolYearId),
        eq(curriculum.semesterNumber, semester.number),
      ),
    )
    .all();
  const assignments = db
    .select({
      id: teachingAssignments.id,
      semesterId: teachingAssignments.semesterId,
      classId: teachingAssignments.classId,
      subjectId: teachingAssignments.subjectId,
      staffId: teachingAssignments.staffId,
      periodsPerWeek: teachingAssignments.periodsPerWeek,
      fromDate: teachingAssignments.fromDate,
      toDate: teachingAssignments.toDate,
    })
    .from(teachingAssignments)
    .where(eq(teachingAssignments.semesterId, semester.id))
    .orderBy(asc(teachingAssignments.fromDate), asc(teachingAssignments.id))
    .all();
  const people = db
    .select({
      id: staff.id,
      fullName: staff.fullName,
      kind: staff.kind,
      active: staff.active,
      departmentId: staff.departmentId,
      departmentName: departments.name,
    })
    .from(staff)
    .leftJoin(departments, eq(departments.id, staff.departmentId))
    .all()
    .sort((a, b) => compareVietnameseNames(a.fullName, b.fullName) || a.id - b.id);
  const holidays = loadHolidays(db);
  const workloads = new Map(
    computeSchoolWorkloads({
      semester,
      date,
      holidays,
      staff: people,
      assignments,
      duties: db
        .select({
          semesterId: staffDuties.semesterId,
          staffId: staffDuties.staffId,
          reduction: dutyTypes.reduction,
        })
        .from(staffDuties)
        .innerJoin(dutyTypes, eq(dutyTypes.id, staffDuties.dutyTypeId))
        .where(eq(staffDuties.semesterId, semester.id))
        .all(),
      overrides: db
        .select({
          semesterId: staffQuotaOverrides.semesterId,
          staffId: staffQuotaOverrides.staffId,
          standardPeriods: staffQuotaOverrides.standardPeriods,
        })
        .from(staffQuotaOverrides)
        .where(eq(staffQuotaOverrides.semesterId, semester.id))
        .all(),
    }).map((item) => [item.staffId, item]),
  );
  const taught = db
    .select({ staffId: staffSubjects.staffId, subjectId: staffSubjects.subjectId })
    .from(staffSubjects)
    .all();
  const coverageInput = {
    semester,
    classes: classRows,
    subjects: subjectRows,
    curriculum: curriculumRows,
    assignments,
  };
  const hasFirst =
    semester.number === 2 &&
    db
      .select({ id: semesters.id })
      .from(semesters)
      .where(and(eq(semesters.schoolYearId, semester.schoolYearId), eq(semesters.number, 1)))
      .get() !== undefined;

  return {
    semester: {
      id: semester.id,
      number: semester.number,
      name: selected.name,
      startDate: semester.startDate,
      endDate: semester.endDate,
    },
    date,
    today: today(),
    classes: classRows.map(({ id, name, grade }) => ({ id, name, grade })),
    subjects: subjectRows,
    curriculum: curriculumRows.map(({ grade, subjectId, periodsPerWeek }) => ({
      grade,
      subjectId,
      periodsPerWeek,
    })),
    assignments: assignments.map(
      ({ id, classId, subjectId, staffId, periodsPerWeek, fromDate, toDate }) => ({
        id,
        classId,
        subjectId,
        staffId,
        periodsPerWeek,
        fromDate,
        toDate,
      }),
    ),
    teachers: people
      .filter((person) => workloads.has(person.id))
      .map(({ id, fullName, active, departmentId, departmentName }) => ({
        id,
        fullName,
        active,
        departmentId,
        departmentName,
        subjectIds: taught.filter((row) => row.staffId === id).map((row) => row.subjectId),
        workload: workloads.get(id)!,
      })),
    coverage: checkCurriculumCoverage({ ...coverageInput, date }),
    changes: coverageChanges({ ...coverageInput, holidays }),
    canCopy: hasFirst,
  };
}
