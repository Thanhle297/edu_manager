import "server-only";
import { asc, desc, eq, isNull, and } from "drizzle-orm";
import { getDb } from "@/db/client";
import { schoolYears, semesters, staff, user, type UserRole } from "@/db/schema";
import type { SelectedSemester } from "@/lib/semester-shared";
import { requireAdmin } from "@/server/authz";

export interface AccountRow {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  banned: boolean;
  staffId: number | null;
  staffCode: string | null;
  staffName: string | null;
  staffActive: boolean | null;
}

export interface StaffOption {
  id: number;
  code: string;
  fullName: string;
  email: string | null;
}

export async function listAccounts(): Promise<AccountRow[]> {
  await requireAdmin();
  return getDb()
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      banned: user.banned,
      staffId: user.staffId,
      staffCode: staff.code,
      staffName: staff.fullName,
      staffActive: staff.active,
    })
    .from(user)
    .leftJoin(staff, eq(staff.id, user.staffId))
    .orderBy(asc(user.role), asc(staff.code), asc(user.email))
    .all();
}

/** Nhân sự đang hoạt động và chưa có tài khoản. */
export async function listUnlinkedStaff(): Promise<StaffOption[]> {
  await requireAdmin();
  return getDb()
    .select({ id: staff.id, code: staff.code, fullName: staff.fullName, email: staff.email })
    .from(staff)
    .leftJoin(user, eq(user.staffId, staff.id))
    .where(and(eq(staff.active, true), isNull(user.id)))
    .orderBy(asc(staff.code))
    .all();
}

/** Mọi học kỳ, mới nhất trước, cho bộ chọn học kỳ. */
export async function listSemesters(): Promise<SelectedSemester[]> {
  await requireAdmin();
  return getDb()
    .select({
      id: semesters.id,
      schoolYearId: semesters.schoolYearId,
      number: semesters.number,
      yearName: schoolYears.name,
      startDate: semesters.startDate,
      endDate: semesters.endDate,
      weeks: semesters.weeks,
      standardPeriods: semesters.standardPeriods,
      isCurrent: semesters.isCurrent,
    })
    .from(semesters)
    .innerJoin(schoolYears, eq(schoolYears.id, semesters.schoolYearId))
    .orderBy(desc(semesters.startDate))
    .all()
    .map(({ yearName, ...row }) => ({ ...row, name: `Học kỳ ${row.number}, năm học ${yearName}` }));
}
