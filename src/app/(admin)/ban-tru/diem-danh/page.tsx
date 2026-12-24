import type { Metadata } from "next";

import { ExportButton } from "@/components/export-button";
import { PageHeader } from "@/components/page-header";
import { AttendanceBoard } from "@/features/boarding-students/components/attendance-board";
import { MealReport } from "@/features/boarding-students/components/meal-report";
import { getAdminAttendance, getMealReport } from "@/features/boarding-students/queries";
import { isSupportedDate } from "@/features/boarding-students/schemas";
import { requireAdminPage } from "@/lib/page-guard";
import { today } from "@/lib/today";

export const metadata: Metadata = { title: "Điểm danh bán trú" };

export default async function AttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ ngay?: string | string[] }>;
}) {
  await requireAdminPage();
  const { ngay } = await searchParams;
  const date = typeof ngay === "string" && isSupportedDate(ngay) ? ngay : today();
  const [board, report] = await Promise.all([getAdminAttendance(date), getMealReport(date)]);
  return (
    <>
      <PageHeader
        title="Điểm danh bán trú"
        actions={<ExportButton href={`/api/export/suat-an?date=${date}`} />}
      />
      <div className="space-y-8">
        <MealReport report={report} />
        <AttendanceBoard
          key={date}
          board={board}
          role="admin"
          basePath="/ban-tru/diem-danh"
          emptyMessage="Không có học sinh đăng ký bán trú ngày này."
        />
      </div>
    </>
  );
}
