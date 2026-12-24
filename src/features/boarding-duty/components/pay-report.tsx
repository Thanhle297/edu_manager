import Link from "next/link";

import { ExportButton } from "@/components/export-button";
import { PageHeader } from "@/components/page-header";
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
import { addMonths } from "@/domain";

import type { getPayReport } from "../queries";
import { formatVnd } from "../schemas";
import { PrintButton } from "@/components/print-button";

type Report = Awaited<ReturnType<typeof getPayReport>>;

export function PayReport({
  report,
  currentMonth,
}: {
  report: Report;
  currentMonth: string;
}) {
  const { summary, shifts, codes, unconfirmed } = report;
  const { month, staff, total, warnings } = summary;
  const [year, number] = month.split("-");
  const countOf = (list: { shiftId: number; count: number }[], shiftId: number) =>
    list.find((item) => item.shiftId === shiftId)?.count ?? 0;
  const monthLink = (value: string, label: string) => (
    <Button variant="outline" asChild className="no-print">
      <Link href={`/ban-tru/cong-truc?thang=${value}`}>{label}</Link>
    </Button>
  );

  return (
    <>
      <PageHeader
        title={`Công trực tháng ${number}/${year}`}
        description="Chỉ tính lượt đã xác nhận trực, theo đơn giá lúc xác nhận."
        actions={
          <>
            <ExportButton href={`/api/export/cong-truc?month=${month}`} />
            <PrintButton />
          </>
        }
      />
      <div className="no-print mb-4 flex flex-wrap items-center gap-2">
        {monthLink(addMonths(month, -1), "Tháng trước")}
        {monthLink(currentMonth, "Tháng này")}
        {monthLink(addMonths(month, 1), "Tháng sau")}
        <form action="/ban-tru/cong-truc" className="flex gap-2">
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
      {unconfirmed > 0 ? (
        <Alert className="mb-3">
          <AlertDescription>
            Còn {unconfirmed} lượt đã qua ngày mà chưa xác nhận, chưa được tính công.
          </AlertDescription>
        </Alert>
      ) : null}
      {warnings.length > 0 ? (
        <Alert variant="destructive" className="mb-3">
          <AlertDescription>
            <ul>
              {warnings.map((warning) => (
                <li key={warning.dutyId}>{warning.message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Người trực</TableHead>
              {shifts.map((shift) => (
                <TableHead key={shift.id} className="text-right">
                  {shift.name}
                </TableHead>
              ))}
              <TableHead className="text-right">Tổng buổi</TableHead>
              <TableHead className="text-right">Tổng tiền</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {staff.length === 0 ? (
              <TableRow>
                <TableCell colSpan={shifts.length + 3} className="h-24 text-center text-muted-foreground">
                  Chưa có lượt trực nào được xác nhận trong tháng.
                </TableCell>
              </TableRow>
            ) : (
              staff.map((person) => (
                <TableRow key={person.staffId}>
                  <TableCell>
                    {person.fullName} ({codes[person.staffId]})
                  </TableCell>
                  {shifts.map((shift) => (
                    <TableCell key={shift.id} className="text-right">
                      {countOf(person.shifts, shift.id)}
                    </TableCell>
                  ))}
                  <TableCell className="text-right">{person.count}</TableCell>
                  <TableCell className="text-right">{formatVnd(person.amountVnd)}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell>Tổng cộng</TableCell>
              {shifts.map((shift) => (
                <TableCell key={shift.id} className="text-right">
                  {staff.reduce((sum, person) => sum + countOf(person.shifts, shift.id), 0)}
                </TableCell>
              ))}
              <TableCell className="text-right">{total.count}</TableCell>
              <TableCell className="text-right">{formatVnd(total.amountVnd)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
    </>
  );
}
