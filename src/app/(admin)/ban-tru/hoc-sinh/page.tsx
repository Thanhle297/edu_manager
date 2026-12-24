import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { StudentListView } from "@/features/boarding-students/components/student-list";
import { getStudentList } from "@/features/boarding-students/queries";
import { requireAdminPage } from "@/lib/page-guard";

export const metadata: Metadata = { title: "Học sinh bán trú" };

export default async function StudentsPage() {
  await requireAdminPage();
  const list = await getStudentList();
  if (!list) {
    return (
      <>
        <PageHeader title="Học sinh bán trú" />
        <p className="text-muted-foreground">
          Chưa có năm học. Vào{" "}
          <Link className="underline" href="/danh-muc">
            Danh mục
          </Link>{" "}
          để tạo trước.
        </p>
      </>
    );
  }
  return <StudentListView list={list} />;
}
