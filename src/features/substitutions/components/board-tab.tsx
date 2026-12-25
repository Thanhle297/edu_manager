"use client";

import { CalendarOffIcon, CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { PrintButton } from "@/components/print-button";
import { Badge } from "@/components/ui/badge";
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
import { useHydrated } from "@/components/use-hydrated";
import { addDays, eachDate, formatDate, periodLabel } from "@/domain";
import { cn } from "@/lib/utils";

import type { DutyOnLeave, SubstitutionBoard } from "../queries";
import type { SubstitutionRow } from "../rules";
import { AssignDialog } from "./assign-dialog";
import { dayTitle, lessonTitle } from "../lesson-title";
import { SectionHeader } from "./section-header";

export type BoardMode = "ngay" | "tuan";

/** Vạch đậm phân cách hai ngày. */
const NEW_DAY = "border-t-2 border-t-foreground/30";

export function BoardTab({ board, mode }: { board: SubstitutionBoard; mode: BoardMode }) {
  const { from, to, today, holidays, rows, duties } = board;
  const hydrated = useHydrated();
  const [openKey, setOpenKey] = useState<string | null>(null);
  // Lấy từ dữ liệu mới nhất: sau khi bị từ chối vì lệch, hộp thoại thấy ngay lượt của người khác.
  const openRow = rows.find((row) => row.key === openKey);
  const step = mode === "ngay" ? 1 : 7;
  const unit = mode === "ngay" ? "Ngày" : "Tuần";
  // Ngày trường nghỉ không có tiết nào, nên mỗi ngày một dòng nêu tên ngày nghỉ, xen theo thứ tự ngày.
  const lines: { date: string; holiday?: string; row?: SubstitutionRow }[] = [
    ...holidays.map(({ date, name }) => ({ date, holiday: name })),
    ...rows.map((row) => ({ date: row.date, row })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const allHolidays = holidays.length === eachDate(from, to).length;
  const countOf = (status: SubstitutionRow["status"]) =>
    rows.filter((row) => row.status === status).length;

  const link = (kind: BoardMode, date: string, label: string) => (
    <Button variant="outline" asChild>
      <Link href={`/day-thay?tab=day-thay&${kind}=${date}`}>{label}</Link>
    </Button>
  );

  return (
    <>
      <SectionHeader
        tab="day-thay"
        title="Bảng phân công dạy thay"
        description={
          mode === "ngay" ? dayTitle(from) : `Tuần từ ${formatDate(from)} đến ${formatDate(to)}`
        }
        actions={<PrintButton />}
      />
      <div className="no-print mb-4 flex flex-wrap items-center gap-2">
        {link(mode, addDays(from, -step), `${unit} trước`)}
        {link(mode, today, mode === "ngay" ? "Hôm nay" : "Tuần này")}
        {link(mode, addDays(from, step), `${unit} sau`)}
        <form action="/day-thay" className="flex gap-2">
          <input type="hidden" name="tab" value="day-thay" />
          <Input
            key={`${mode}-${from}`}
            type="date"
            name={mode}
            aria-label={mode === "ngay" ? "Chọn ngày" : "Chọn ngày trong tuần"}
            defaultValue={from}
            className="w-40"
          />
          <Button type="submit" variant="outline">
            Xem
          </Button>
        </form>
        {mode === "ngay"
          ? link("tuan", from, "Xem cả tuần")
          : link("ngay", from <= today && today <= to ? today : from, "Xem theo ngày")}
      </div>

      <p className="no-print mb-3" data-testid="tom-tat">
        {rows.length} tiết cần dạy thay: {countOf("covered")} tiết đã có người,{" "}
        <span className={cn(countOf("uncovered") > 0 && "font-semibold text-destructive")}>
          {countOf("uncovered")} tiết chưa có người
        </span>
        {countOf("review") > 0 ? (
          <span className="font-semibold text-destructive">
            , {countOf("review")} tiết cần xem lại
          </span>
        ) : null}
        .
      </p>

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Ngày</TableHead>
              <TableHead>Tiết</TableHead>
              <TableHead>Lớp</TableHead>
              <TableHead>Môn</TableHead>
              <TableHead>Giáo viên vắng</TableHead>
              <TableHead>Giáo viên dạy thay</TableHead>
              <TableHead>Ghi chú</TableHead>
              <TableHead className="no-print">
                <span className="sr-only">Thao tác</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map(({ date, holiday, row }, index) => {
              const newDay = index > 0 && lines[index - 1].date !== date;
              return row ? (
                <LessonLine
                  key={row.key}
                  row={row}
                  today={today}
                  newDay={newDay}
                  disabled={!hydrated}
                  onOpen={() => setOpenKey(row.key)}
                />
              ) : (
                <TableRow
                  key={date}
                  className={cn("bg-muted hover:bg-muted", newDay && NEW_DAY)}
                >
                  <TableCell>{dayTitle(date)}</TableCell>
                  <TableCell colSpan={7} className="font-medium whitespace-normal">
                    <span className="flex items-center gap-1">
                      <CalendarOffIcon aria-hidden className="size-4 shrink-0" />
                      Trường nghỉ: {holiday}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
            {rows.length === 0 && !allHolidays ? (
              <TableRow>
                <TableCell colSpan={8} className="h-24 text-center text-muted-foreground">
                  Không có tiết nào vắng giáo viên.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
          {countOf("review") > 0 ? (
            // Đặt ở chân bảng để trình duyệt in lại ở cuối mỗi trang giấy; không để chú thích rơi
            // sang một trang không có tiết nào.
            <TableFooter className="hidden break-before-avoid bg-transparent font-normal print:table-footer-group">
              <TableRow className="break-before-avoid">
                <TableCell colSpan={7}>* Có thể thay đổi, liên hệ BGH</TableCell>
              </TableRow>
            </TableFooter>
          ) : null}
        </Table>
      </div>

      <DutyList duties={duties} />

      {openRow ? (
        <AssignDialog
          key={openRow.key}
          row={openRow}
          today={today}
          onClose={() => setOpenKey(null)}
        />
      ) : null}
    </>
  );
}

function LessonLine({
  row,
  today,
  newDay,
  disabled,
  onOpen,
}: {
  row: SubstitutionRow;
  today: string;
  newDay: boolean;
  disabled: boolean;
  onOpen: () => void;
}) {
  const title = lessonTitle(row);
  const action = row.status === "uncovered" ? "Tìm người" : "Đổi người";
  return (
    <TableRow
      aria-label={title}
      data-status={row.status}
      className={cn(
        newDay && NEW_DAY,
        row.status === "uncovered" && "bg-amber-100 hover:bg-amber-100",
        row.status === "review" && "bg-red-50 hover:bg-red-50 print:bg-transparent",
      )}
    >
      <TableCell>
        {dayTitle(row.date)}
        {row.date === today ? (
          <Badge variant="secondary" className="no-print ml-1">
            Hôm nay
          </Badge>
        ) : row.date < today ? (
          <Badge variant="outline" className="no-print ml-1">
            Đã qua
          </Badge>
        ) : null}
      </TableCell>
      <TableCell>
        <span className="block first-letter:uppercase">{periodLabel(row.session, row.period)}</span>
        {row.time ? <span className="block text-xs text-muted-foreground">{row.time}</span> : null}
      </TableCell>
      <TableCell className="font-medium">{row.className}</TableCell>
      <TableCell className="whitespace-normal">{row.subjectName}</TableCell>
      <TableCell className="whitespace-normal">{row.absent.fullName}</TableCell>
      <TableCell className="whitespace-normal">
        {row.substitute ? (
          <span className="font-medium">
            {row.substitute.fullName}
            {row.status === "review" ? <span className="hidden print:inline"> *</span> : null}
          </span>
        ) : (
          <span className="flex items-center gap-1 font-semibold text-amber-900">
            <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
            Chưa có người
          </span>
        )}
        {row.warnings.length > 0 ? (
          // Chỉ để BGH xử lý; bản in dán bảng tin thay bằng dấu *.
          <span className="no-print block text-xs text-destructive">
            <span className="flex items-center gap-1 font-semibold">
              <CircleAlertIcon aria-hidden className="size-3 shrink-0" />
              Cần xem lại
            </span>
            {row.warnings.map((warning) => (
              <span key={warning} className="block">
                {warning}
              </span>
            ))}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="max-w-56 whitespace-normal">{row.note}</TableCell>
      <TableCell className="no-print text-right">
        <Button
          size="sm"
          variant={row.status === "covered" ? "outline" : "default"}
          disabled={disabled}
          aria-label={`${action}: ${title}`}
          onClick={onOpen}
        >
          {action}
        </Button>
      </TableCell>
    </TableRow>
  );
}

function DutyList({ duties }: { duties: DutyOnLeave[] }) {
  if (duties.length === 0) return null;
  return (
    <section className="no-print mt-6 space-y-2">
      <h2 className="font-semibold">Ca trực bán trú bị ảnh hưởng ({duties.length})</h2>
      <ul aria-label="Ca trực bán trú bị ảnh hưởng" className="space-y-1">
        {duties.map((duty) => (
          <li key={duty.id} className="flex flex-wrap items-center gap-x-3 rounded-md border px-3 py-2">
            <span>
              {dayTitle(duty.date)}, {duty.shiftName} ({duty.time}), {duty.locationName}:{" "}
              <span className="font-medium">{duty.fullName}</span>
            </span>
            <Link
              href={`/ban-tru/truc?tuan=${duty.date}`}
              className="text-primary underline"
              aria-label={`Mở lịch trực tuần có ngày ${formatDate(duty.date)}`}
            >
              Mở lịch trực
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
