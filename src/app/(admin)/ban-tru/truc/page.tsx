import type { Metadata } from "next";

import { isValidDate } from "@/domain";
import { DutyBoard } from "@/features/boarding-duty/components/duty-board";
import { getWeekBoard } from "@/features/boarding-duty/queries";
import { inSupportedYears } from "@/features/boarding-duty/schemas";
import { requireAdminPage } from "@/lib/page-guard";
import { today } from "@/lib/today";

export const metadata: Metadata = { title: "Lịch trực bán trú" };

export default async function DutyPage({
  searchParams,
}: {
  searchParams: Promise<{ tuan?: string | string[] }>;
}) {
  await requireAdminPage();
  const { tuan } = await searchParams;
  const date = typeof tuan === "string" && isValidDate(tuan) && inSupportedYears(tuan) ? tuan : today();
  const board = await getWeekBoard(date);
  return <DutyBoard key={board.monday} board={board} />;
}
