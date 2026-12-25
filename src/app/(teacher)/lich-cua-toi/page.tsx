import type { Metadata } from "next";

import { WeekSchedule } from "@/features/my-schedule/components/week-schedule";
import { getMySchedule } from "@/features/my-schedule/queries";
import { isSupportedDate } from "@/lib/dates-input";
import { requireStaffPage } from "@/lib/page-guard";
import { today } from "@/lib/today";

export const metadata: Metadata = { title: "Lịch của tôi" };

export default async function MySchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ tuan?: string | string[] }>;
}) {
  await requireStaffPage();
  const { tuan } = await searchParams;
  const schedule = await getMySchedule(isSupportedDate(tuan) ? tuan : today());
  return <WeekSchedule key={schedule.monday} schedule={schedule} />;
}
