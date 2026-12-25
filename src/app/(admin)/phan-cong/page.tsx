import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { clampToSemester } from "@/domain";
import { AssignmentPage } from "@/features/assignments/components/assignment-page";
import { getAssignmentBoard } from "@/features/assignments/queries";
import { isSupportedDate } from "@/lib/dates-input";
import { requireAdminPage } from "@/lib/page-guard";
import { getSelectedSemester } from "@/lib/semester";
import { today } from "@/lib/today";

export const metadata: Metadata = { title: "Phân công" };

export default async function AssignmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<"tab" | "ngay", string | string[] | undefined>>;
}) {
  await requireAdminPage();
  const semester = await getSelectedSemester();
  if (!semester) {
    return (
      <>
        <PageHeader title="Phân công giảng dạy" />
        <p className="text-muted-foreground">
          Chưa có học kỳ nào.{" "}
          <Link href="/danh-muc" className="font-medium text-primary underline">
            Tạo năm học ở Danh mục
          </Link>{" "}
          trước khi phân công.
        </p>
      </>
    );
  }

  const { tab, ngay } = await searchParams;
  const date = clampToSemester(isSupportedDate(ngay) ? ngay : today(), semester);
  return (
    <AssignmentPage
      board={await getAssignmentBoard(semester, date)}
      tab={tab === "giao-vien" ? tab : "lop"}
    />
  );
}
