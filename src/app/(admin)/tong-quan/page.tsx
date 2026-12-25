import type { Metadata } from "next";

import { DashboardView } from "@/features/dashboard/components/dashboard-view";
import { getDashboard } from "@/features/dashboard/queries";
import { requireAdminPage } from "@/lib/page-guard";
import { getSelectedSemester } from "@/lib/semester";

export const metadata: Metadata = { title: "Tổng quan" };

export default async function DashboardPage() {
  await requireAdminPage();
  return <DashboardView data={await getDashboard(await getSelectedSemester())} />;
}
