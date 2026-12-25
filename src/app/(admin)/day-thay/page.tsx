import type { Metadata } from "next";

import { addDays, addMonths, monthOf, monthRange, weekStart } from "@/domain";
import { BoardTab } from "@/features/substitutions/components/board-tab";
import { LeavesTab } from "@/features/substitutions/components/leaves-tab";
import { findTab, type SubstitutionTab } from "@/features/substitutions/components/section-header";
import { SummaryTab } from "@/features/substitutions/components/summary-tab";
import {
  getMonthlySummary,
  getSubstitutionBoard,
  listLeaves,
  listStaffOptions,
} from "@/features/substitutions/queries";
import { isSupportedDate, isSupportedMonth } from "@/lib/dates-input";
import { requireAdminPage } from "@/lib/page-guard";
import { today } from "@/lib/today";

export const metadata: Metadata = { title: "Dạy thay" };

type Params = Record<
  "tab" | "ngay" | "tuan" | "thang" | "tu" | "den" | "nguoi",
  string | string[] | undefined
>;

/** Không ghi `tab` thì đoán theo tham số đi kèm, để liên kết ngắn từ trang khác vẫn đúng chỗ. */
function pickTab({ tab, ngay, tuan, thang }: Params): SubstitutionTab {
  return findTab(tab) ?? (ngay || tuan ? "day-thay" : thang ? "tong-hop" : "nghi-phep");
}

async function Leaves({ params }: { params: Params }) {
  const now = today();
  const month = monthOf(now);
  const people = await listStaffOptions();
  // Mặc định từ đầu tháng này đến hết tháng sau.
  const from = isSupportedDate(params.tu) ? params.tu : monthRange(month).from;
  const to = isSupportedDate(params.den) ? params.den : monthRange(addMonths(month, 1)).to;
  const filter = {
    from: from <= to ? from : to,
    to: from <= to ? to : from,
    staffId: people.find((person) => String(person.staffId) === params.nguoi)?.staffId ?? null,
  };
  return <LeavesTab rows={await listLeaves(filter)} people={people} filter={filter} today={now} />;
}

async function Board({ params }: { params: Params }) {
  if (isSupportedDate(params.ngay)) {
    const board = await getSubstitutionBoard(params.ngay, params.ngay);
    return <BoardTab key={`ngay-${board.from}`} board={board} mode="ngay" />;
  }
  const monday = weekStart(isSupportedDate(params.tuan) ? params.tuan : today());
  // TKB chỉ có từ thứ Hai đến thứ Bảy.
  const board = await getSubstitutionBoard(monday, addDays(monday, 5));
  return <BoardTab key={`tuan-${monday}`} board={board} mode="tuan" />;
}

async function Summary({ params }: { params: Params }) {
  const currentMonth = monthOf(today());
  const month = isSupportedMonth(params.thang) ? params.thang : currentMonth;
  return <SummaryTab summary={await getMonthlySummary(month)} currentMonth={currentMonth} />;
}

const SECTIONS = { "nghi-phep": Leaves, "day-thay": Board, "tong-hop": Summary };

export default async function SubstitutionPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  await requireAdminPage();
  const params = await searchParams;
  const Section = SECTIONS[pickTab(params)];
  return <Section params={params} />;
}
