import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { AdminShell } from "@/components/nav/admin-shell";
import { TeacherShell } from "@/components/nav/teacher-shell";
import { PageHeader } from "@/components/page-header";
import { listSemesters } from "@/features/auth/queries";
import { ChangePasswordForm } from "@/features/auth/components/change-password-form";
import { requireStaffPage } from "@/lib/page-guard";
import { getSelectedSemester } from "@/lib/semester";
import { MIN_PASSWORD_LENGTH } from "@/server/auth";
import { ForbiddenError, requireAdmin, UnauthenticatedError, type Actor } from "@/server/authz";

export const metadata: Metadata = { title: "Đổi mật khẩu" };

async function findAdmin(): Promise<Actor | null> {
  await connection();
  try {
    return await requireAdmin();
  } catch (error) {
    if (error instanceof UnauthenticatedError) redirect("/dang-nhap");
    if (error instanceof ForbiddenError) return null;
    throw error;
  }
}

/** Dùng chung cho BGH và giáo viên nên tự chọn khung giao diện theo vai trò. */
export default async function ChangePasswordPage() {
  const admin = await findAdmin();
  const content = (
    <div className="max-w-md">
      <PageHeader title="Đổi mật khẩu" />
      <ChangePasswordForm minLength={MIN_PASSWORD_LENGTH} />
    </div>
  );

  if (admin) {
    const semesters = await listSemesters();
    const selected = await getSelectedSemester();
    return (
      <AdminShell
        userName={admin.user.name}
        hasStaff={admin.staffId !== null}
        semesters={semesters.map(({ id, name }) => ({ id, name }))}
        selectedSemesterId={selected?.id ?? null}
      >
        {content}
      </AdminShell>
    );
  }

  const staff = await requireStaffPage();
  return (
    <TeacherShell userName={staff.user.name} isAdmin={false}>
      {content}
    </TeacherShell>
  );
}
