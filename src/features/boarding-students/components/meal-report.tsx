"use client";

import { PrinterIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useHydrated } from "@/components/use-hydrated";
import { formatDate, type MealCounts, type MealGroup } from "@/domain";

function GroupTable({ title, groups, total }: { title: string; groups: MealGroup[]; total: MealCounts["total"] }) {
  return (
    <div className="rounded-lg border">
      <Table aria-label={title}>
        <TableHeader>
          <TableRow>
            <TableHead>{title}</TableHead>
            <TableHead className="text-right">Đăng ký</TableHead>
            <TableHead className="text-right">Vắng</TableHead>
            <TableHead className="text-right">Suất ăn</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...groups, { id: -1, name: "Tổng", ...total }].map((group) => (
            <TableRow key={group.id ?? "none"} className={group.id === -1 ? "font-semibold" : undefined}>
              <TableCell className="py-1">{group.name}</TableCell>
              <TableCell className="py-1 text-right">{group.registered}</TableCell>
              <TableCell className="py-1 text-right">{group.absent}</TableCell>
              <TableCell className="py-1 text-right">{group.meals}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function MealReport({ report }: { report: MealCounts }) {
  const hydrated = useHydrated();
  return (
    <section aria-labelledby="suat-an" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="suat-an" className="text-lg font-semibold">
          Suất ăn ngày {formatDate(report.date)}: <span data-testid="tong-suat">{report.total.meals}</span> suất
        </h2>
        <Button variant="outline" className="no-print" disabled={!hydrated} onClick={() => window.print()}>
          <PrinterIcon aria-hidden />
          In
        </Button>
      </div>
      {report.holiday !== null ? (
        <p className="rounded-lg border p-3 text-sm font-medium">
          Trường nghỉ ({report.holiday}): không nấu suất ăn.
        </p>
      ) : null}
      <div className="grid items-start gap-3 lg:grid-cols-2 print:grid-cols-2">
        <GroupTable title="Lớp" groups={report.byClass} total={report.total} />
        <div className="space-y-3">
          <GroupTable title="Phòng ăn" groups={report.byLocation} total={report.total} />
          <div className="rounded-lg border p-3 text-sm">
            <h3 className="font-semibold">Ăn kiêng ({report.dietNotes.length})</h3>
            <ul>
              {report.dietNotes.map((item) => (
                <li key={item.studentId}>
                  {item.fullName} ({item.className}, {item.locationName}): {item.note}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
