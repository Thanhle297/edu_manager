import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { StudentDetailView } from "@/features/boarding-students/components/student-detail";
import { getStudentDetail } from "@/features/boarding-students/queries";
import { requireAdminPage } from "@/lib/page-guard";

export const metadata: Metadata = { title: "Hồ sơ học sinh" };

export default async function StudentPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const id = Number((await params).id);
  const detail = Number.isSafeInteger(id) && id > 0 ? await getStudentDetail(id) : null;
  if (!detail) notFound();
  return <StudentDetailView detail={detail} />;
}
