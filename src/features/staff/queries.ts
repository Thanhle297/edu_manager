import "server-only";
import { and, asc, count, eq, gte, isNull, or } from "drizzle-orm";

import { getDb } from "@/db/client";
import {
  boardingDuties,
  classes,
  departments,
  dutyTypes,
  semesters,
  staff,
  staffDuties,
  staffQuotaOverrides,
  staffSubjects,
  subjects,
  teachingAssignments,
  user,
  type StaffKind,
} from "@/db/schema";
import { clampToSemester, compareVietnameseNames, computeWorkload, type Workload } from "@/domain";
import type { SelectedSemester } from "@/lib/semester-shared";
import { today } from "@/lib/today";
import { requireAdmin } from "@/server/authz";
import { loadHolidays } from "@/server/holidays";

export interface StaffRow {
  id: number;
  code: string;
  fullName: string;
  kind: StaffKind;
  departmentId: number | null;
  departmentName: string | null;
  active: boolean;
  subjects: string[];
}

export interface Option {
  id: number;
  name: string;
}

export interface StaffFormOptions {
  departments: Option[];
  subjects: Option[];
}

/** Danh sách không gửi email, điện thoại xuống trình duyệt. */
export async function listStaff(): Promise<StaffRow[]> {
  await requireAdmin();
  const db = getDb();
  const taught = db
    .select({ staffId: staffSubjects.staffId, name: subjects.shortName })
    .from(staffSubjects)
    .innerJoin(subjects, eq(subjects.id, staffSubjects.subjectId))
    .orderBy(asc(subjects.id))
    .all();
  return db
    .select({
      id: staff.id,
      code: staff.code,
      fullName: staff.fullName,
      kind: staff.kind,
      departmentId: staff.departmentId,
      departmentName: departments.name,
      active: staff.active,
    })
    .from(staff)
    .leftJoin(departments, eq(departments.id, staff.departmentId))
    .orderBy(asc(staff.code))
    .all()
    .map((row) => ({
      ...row,
      subjects: taught.filter((item) => item.staffId === row.id).map((item) => item.name),
    }));
}

export async function getStaffFormOptions(): Promise<StaffFormOptions> {
  await requireAdmin();
  const db = getDb();
  return {
    departments: db
      .select({ id: departments.id, name: departments.name })
      .from(departments)
      .orderBy(asc(departments.name))
      .all(),
    subjects: db
      .select({ id: subjects.id, name: subjects.name })
      .from(subjects)
      .orderBy(asc(subjects.id))
      .all(),
  };
}

export interface StaffSemester {
  duties: { id: number; name: string; className: string | null; reduction: number }[];
  dutyTypes: { id: number; name: string; isHomeroom: boolean }[];
  /** Lớp của năm học, kèm tên GVCN hiện tại nếu có. */
  classes: { id: number; name: string; homeroom: string | null }[];
  override: number | null;
  /** Ngày tính `workload`: hôm nay, nằm ngoài học kỳ thì ngày đầu hoặc ngày cuối học kỳ. */
  workloadDate: string;
  workload: Workload;
}

export interface StaffDetail {
  person: {
    id: number;
    code: string;
    fullName: string;
    kind: StaffKind;
    departmentId: number | null;
    email: string | null;
    phone: string | null;
    active: boolean;
    subjectIds: number[];
  };
  /** `null` khi chưa có học kỳ hoặc là bảo mẫu. */
  semester: StaffSemester | null;
  impact: {
    /** Phân công trong học kỳ hiện tại chưa kết thúc tính đến hôm nay, kể cả phân công sẽ bắt đầu sau. */
    currentAssignments: number;
    /** Lớp đang chủ nhiệm trong học kỳ hiện tại. */
    homerooms: string[];
    upcomingDuties: number;
    hasAccount: boolean;
  };
}

export async function getStaffDetail(
  staffId: number,
  selected: SelectedSemester | null,
): Promise<StaffDetail | null> {
  await requireAdmin();
  const db = getDb();
  const person = db.select().from(staff).where(eq(staff.id, staffId)).get();
  if (!person) return null;

  const subjectIds = db
    .select({ id: staffSubjects.subjectId })
    .from(staffSubjects)
    .where(eq(staffSubjects.staffId, staffId))
    .all()
    .map((row) => row.id);

  const currentAssignments = db
    .select({ total: count() })
    .from(teachingAssignments)
    .innerJoin(semesters, eq(semesters.id, teachingAssignments.semesterId))
    .where(
      and(
        eq(teachingAssignments.staffId, staffId),
        eq(semesters.isCurrent, true),
        or(isNull(teachingAssignments.toDate), gte(teachingAssignments.toDate, today())),
      ),
    )
    .get()!.total;
  const upcomingDuties = db
    .select({ total: count() })
    .from(boardingDuties)
    .where(
      and(
        eq(boardingDuties.staffId, staffId),
        eq(boardingDuties.status, "planned"),
        gte(boardingDuties.date, today()),
      ),
    )
    .get()!.total;
  const account = db.select({ id: user.id }).from(user).where(eq(user.staffId, staffId)).get();
  const homeroomClasses = db
    .select({ name: classes.name })
    .from(staffDuties)
    .innerJoin(classes, eq(classes.id, staffDuties.classId))
    .innerJoin(semesters, eq(semesters.id, staffDuties.semesterId))
    .where(and(eq(staffDuties.staffId, staffId), eq(semesters.isCurrent, true)))
    .orderBy(asc(classes.name))
    .all()
    .map((row) => row.name);
  const impact = { currentAssignments, homerooms: homeroomClasses, upcomingDuties, hasAccount: Boolean(account) };

  if (!selected || person.kind !== "teacher") return { person: { ...person, subjectIds }, semester: null, impact };

  const duties = db
    .select({
      id: staffDuties.id,
      name: dutyTypes.name,
      className: classes.name,
      reduction: dutyTypes.reduction,
    })
    .from(staffDuties)
    .innerJoin(dutyTypes, eq(dutyTypes.id, staffDuties.dutyTypeId))
    .leftJoin(classes, eq(classes.id, staffDuties.classId))
    .where(and(eq(staffDuties.staffId, staffId), eq(staffDuties.semesterId, selected.id)))
    .orderBy(asc(dutyTypes.id), asc(classes.name))
    .all();
  const homerooms = db
    .select({ classId: staffDuties.classId, name: staff.fullName })
    .from(staffDuties)
    .innerJoin(staff, eq(staff.id, staffDuties.staffId))
    .where(eq(staffDuties.semesterId, selected.id))
    .all()
    .filter((row) => row.classId !== null)
    .sort((a, b) => compareVietnameseNames(a.name, b.name));
  const override =
    db
      .select({ value: staffQuotaOverrides.standardPeriods })
      .from(staffQuotaOverrides)
      .where(
        and(
          eq(staffQuotaOverrides.staffId, staffId),
          eq(staffQuotaOverrides.semesterId, selected.id),
        ),
      )
      .get()?.value ?? null;
  const assignments = db
    .select({
      periodsPerWeek: teachingAssignments.periodsPerWeek,
      fromDate: teachingAssignments.fromDate,
      toDate: teachingAssignments.toDate,
    })
    .from(teachingAssignments)
    .where(
      and(
        eq(teachingAssignments.staffId, staffId),
        eq(teachingAssignments.semesterId, selected.id),
      ),
    )
    .all();

  const workloadDate = clampToSemester(today(), selected);

  return {
    person: { ...person, subjectIds },
    semester: {
      duties,
      dutyTypes: db
        .select({ id: dutyTypes.id, name: dutyTypes.name, isHomeroom: dutyTypes.isHomeroom })
        .from(dutyTypes)
        .orderBy(asc(dutyTypes.id))
        .all(),
      classes: db
        .select({ id: classes.id, name: classes.name })
        .from(classes)
        .where(eq(classes.schoolYearId, selected.schoolYearId))
        .orderBy(asc(classes.grade), asc(classes.name))
        .all()
        .map((item) => ({
          ...item,
          homeroom: homerooms.find((row) => row.classId === item.id)?.name ?? null,
        })),
      override,
      workloadDate,
      workload: computeWorkload({
        assignments,
        duties,
        semester: selected,
        date: workloadDate,
        holidays: loadHolidays(db),
        overrideStandardPeriods: override,
      }),
    },
    impact,
  };
}
