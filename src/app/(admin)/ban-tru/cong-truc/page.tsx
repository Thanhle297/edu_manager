import type { Metadata } from "next";

import { monthOf } from "@/domain";
import { PayReport } from "@/features/boarding-duty/components/pay-report";
import { getPayReport } from "@/features/boarding-duty/queries";
import { isSupportedMonth } from "@/lib/dates-input";
import { requireAdminPage } from "@/lib/page-guard";
import { today } from "@/lib/today";

export const metadata: Metadata = { title: "Công trực" };

export default async function DutyPayPage({
  searchParams,
}: {
  searchParams: Promise<{ thang?: string | string[] }>;
}) {
  await requireAdminPage();
  const { thang } = await searchParams;
  const currentMonth = monthOf(today());
  const month = isSupportedMonth(thang) ? thang : currentMonth;
  return <PayReport report={await getPayReport(month)} currentMonth={currentMonth} />;
}
