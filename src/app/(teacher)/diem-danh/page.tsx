import type { Metadata } from "next";

import { PageHeader } from "@/components/page-header";
import { AttendanceBoard } from "@/features/boarding-students/components/attendance-board";
import { getStaffAttendance } from "@/features/boarding-students/queries";
import { isSupportedDate } from "@/features/boarding-students/schemas";
import { requireStaffPage } from "@/lib/page-guard";
import { today } from "@/lib/today";

export const metadata: Metadata = { title: "Điểm danh" };

export default async function TeacherAttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ ngay?: string | string[] }>;
}) {
  await requireStaffPage();
  const { ngay } = await searchParams;
  const date = typeof ngay === "string" && isSupportedDate(ngay) ? ngay : today();
  const { hasScope, ...board } = await getStaffAttendance(date);
  return (
    <>
      <PageHeader title="Điểm danh bán trú" />
      <AttendanceBoard
        key={date}
        board={board}
        role="staff"
        basePath="/diem-danh"
        emptyMessage={
          hasScope
            ? "Không có học sinh bán trú nào của thầy/cô trong ngày này."
            : "Thầy/cô không có ca trực bán trú ngày này và không chủ nhiệm lớp nào, nên không có học sinh để điểm danh."
        }
      />
    </>
  );
}
