import Link from "next/link";
import { Fragment } from "react";

import { ExportButton } from "@/components/export-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { addMonths, formatDate } from "@/domain";

import type { MonthlySummary } from "../queries";
import type { SubstitutionCounts } from "../rules";
import { SectionHeader } from "./section-header";

/** Ba cột đầu cộng lại đúng bằng "Tổng lượt đã phân". */
const COLUMNS: [key: keyof SubstitutionCounts, label: string][] = [
  ["taught", "Đã dạy thay"],
  ["upcoming", "Đã phân, chưa tới ngày"],
  ["review", "Cần xem lại"],
  ["assigned", "Tổng lượt đã phân"],
  ["missed", "Số tiết vắng"],
  ["uncovered", "Vắng chưa có người thay"],
];

export function SummaryTab({
  summary,
  currentMonth,
}: {
  summary: MonthlySummary;
  currentMonth: string;
}) {
  const { month, from, to, today, staff, total, withoutLeave } = summary;
  const [year, number] = month.split("-");
  const monthLink = (value: string, label: string) => (
    <Button variant="outline" asChild>
      <Link href={`/day-thay?tab=tong-hop&thang=${value}`}>{label}</Link>
    </Button>
  );
  const orphans = withoutLeave.reduce((sum, item) => sum + item.count, 0);

  return (
    <>
      <SectionHeader
        tab="tong-hop"
        title={`Tổng hợp dạy thay tháng ${number}/${year}`}
        description={`"Đã dạy thay" gồm các lượt đến hết ngày ${formatDate(today)}, không gồm lượt cần xem lại.`}
        actions={<ExportButton href={`/api/export/day-thay?from=${from}&to=${to}`} />}
      />
      <div className="no-print mb-4 flex flex-wrap items-center gap-2">
        {monthLink(addMonths(month, -1), "Tháng trước")}
        {monthLink(currentMonth, "Tháng này")}
        {monthLink(addMonths(month, 1), "Tháng sau")}
        <form action="/day-thay" className="flex gap-2">
          <input type="hidden" name="tab" value="tong-hop" />
          <Input
            key={month}
            type="month"
            name="thang"
            aria-label="Chọn tháng"
            defaultValue={month}
            className="w-44"
          />
          <Button type="submit" variant="outline">
            Xem
          </Button>
        </form>
      </div>
      {orphans > 0 ? (
        <Alert className="mb-3">
          <AlertDescription>
            {orphans} lượt không còn đơn nghỉ. Lượt đã diễn ra vẫn tính cho người dạy thay, nhưng
            không tính tiết vắng. Xem lại ngày:{" "}
            {withoutLeave.map(({ date, count }, index) => (
              <Fragment key={date}>
                {index > 0 ? ", " : null}
                <Link href={`/day-thay?tab=day-thay&ngay=${date}`} className="text-primary underline">
                  {formatDate(date)} ({count} lượt)
                </Link>
              </Fragment>
            ))}
            .
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Họ tên</TableHead>
              {COLUMNS.map(([key, label]) => (
                <TableHead key={key} className="h-auto py-2 text-right whitespace-normal">
                  {label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {staff.length === 0 ? (
              <TableRow>
                <TableCell colSpan={COLUMNS.length + 1} className="h-24 text-center text-muted-foreground">
                  Không có tiết vắng hay dạy thay nào trong tháng.
                </TableCell>
              </TableRow>
            ) : (
              staff.map((person) => (
                <TableRow key={person.staffId}>
                  <TableCell>
                    {person.fullName} ({person.code})
                  </TableCell>
                  {COLUMNS.map(([key]) => (
                    <TableCell key={key} className="text-right">
                      {person[key]}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell>Tổng cộng</TableCell>
              {COLUMNS.map(([key]) => (
                <TableCell key={key} className="text-right">
                  {total[key]}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        </Table>
      </div>
    </>
  );
}
