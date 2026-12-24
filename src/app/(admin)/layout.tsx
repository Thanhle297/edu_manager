import { AdminShell } from "@/components/nav/admin-shell";
import { listSemesters } from "@/features/auth/queries";
import { requireAdminPage } from "@/lib/page-guard";
import { getSelectedSemester } from "@/lib/semester";

export default async function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { user, staffId } = await requireAdminPage();
  const semesters = await listSemesters();
  const selected = await getSelectedSemester();

  return (
    <AdminShell
      userName={user.name}
      hasStaff={staffId !== null}
      semesters={semesters.map(({ id, name }) => ({ id, name }))}
      selectedSemesterId={selected?.id ?? null}
    >
      {children}
    </AdminShell>
  );
}
