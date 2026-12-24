import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { StaffDetailView } from "@/features/staff/components/staff-detail";
import { getStaffDetail, getStaffFormOptions } from "@/features/staff/queries";
import { requireAdminPage } from "@/lib/page-guard";
import { getSelectedSemester } from "@/lib/semester";

export const metadata: Metadata = { title: "Hồ sơ nhân sự" };

export default async function StaffDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;
  if (!/^[1-9]\d{0,9}$/.test(id)) notFound();
  const selected = await getSelectedSemester();
  const [detail, options] = await Promise.all([
    getStaffDetail(Number(id), selected),
    getStaffFormOptions(),
  ]);
  if (!detail) notFound();
  return (
    <StaffDetailView key={detail.person.id} detail={detail} options={options} selected={selected} />
  );
}
