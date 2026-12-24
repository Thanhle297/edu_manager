import type { Metadata } from "next";

import { StaffList } from "@/features/staff/components/staff-list";
import { getStaffFormOptions, listStaff } from "@/features/staff/queries";
import { requireAdminPage } from "@/lib/page-guard";

export const metadata: Metadata = { title: "Nhân sự" };

export default async function StaffPage() {
  await requireAdminPage();
  const [rows, options] = await Promise.all([listStaff(), getStaffFormOptions()]);
  return <StaffList rows={rows} options={options} />;
}
