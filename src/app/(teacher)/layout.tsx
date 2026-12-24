import { TeacherShell } from "@/components/nav/teacher-shell";
import { requireStaffPage } from "@/lib/page-guard";

export default async function TeacherLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { user } = await requireStaffPage();
  return (
    <TeacherShell userName={user.name} isAdmin={user.role === "admin"}>
      {children}
    </TeacherShell>
  );
}
