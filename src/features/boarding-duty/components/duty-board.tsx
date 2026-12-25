"use client";

import { CheckIcon, PlusIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { Fragment, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useHydrated } from "@/components/use-hydrated";
import { addDays, formatDate, weekdayLabel, weekdayOf, type DutyStatus } from "@/domain";
import { cn } from "@/lib/utils";

import { removeDuty, setDayStatus, setDutyStatus } from "../actions";
import type { BoardDuty, WeekBoard } from "../queries";
import { BOARDING_KIND_LABELS, DUTY_STATUS_LABELS, formatVnd } from "../schemas";
import { AddDutyDialog, type Cell } from "./add-duty-dialog";
import { CopyWeekDialog } from "./copy-week-dialog";
import { useReturnFocus } from "@/components/use-return-focus";

interface DayChange {
  date: string;
  status: DutyStatus;
  expected: { id: number; status: DutyStatus }[];
}

const STATUS_STYLES: Record<DutyStatus, string> = {
  planned: "border-border bg-background",
  done: "border-primary bg-accent text-accent-foreground",
  absent: "border-destructive/50 bg-destructive/5 text-destructive",
};

const DAY_ACTIONS: Record<DutyStatus, { title: string; done: string }> = {
  done: { title: "Đã trực cả ngày", done: "Đã xác nhận trực" },
  absent: { title: "Vắng cả ngày", done: "Đã đánh dấu vắng" },
  planned: { title: "Bỏ xác nhận cả ngày", done: "Đã bỏ xác nhận" },
};

export function DutyBoard({ board }: { board: WeekBoard }) {
  const { monday, dates, today, holidays, shifts, locations, duties } = board;
  const hydrated = useHydrated();
  const [cell, setCell] = useState<Cell | null>(null);
  const [copying, setCopying] = useState(false);
  // `expected` chụp lúc mở hộp thoại: đúng những gì người dùng đã thấy khi quyết định.
  const [day, setDay] = useState<DayChange | null>(null);
  const [leaving, setLeaving] = useState<{ duty: BoardDuty; status: DutyStatus } | null>(null);
  const returnTo = useReturnFocus(Boolean(cell || copying || day || leaving));

  async function report(promise: ReturnType<typeof removeDuty>, message: string) {
    const result = await promise;
    if (result.ok) toast.success(message);
    else toast.error(result.message);
  }

  const changeStatus = (duty: BoardDuty, status: DutyStatus) =>
    report(
      setDutyStatus({ dutyId: duty.id, status, expected: duty.status }),
      `${duty.fullName}: ${DUTY_STATUS_LABELS[status].toLowerCase()}.`,
    );

  async function confirmDay(target: DayChange) {
    const result = await setDayStatus(target);
    if (!result.ok) {
      // Đóng hộp thoại để người dùng xem lại lưới vừa được làm mới.
      toast.error(result.message);
      return true;
    }
    const { changed, skipped } = result.data;
    toast.success(`${DAY_ACTIONS[target.status].done} ${changed} lượt.`);
    if (skipped.length > 0) toast.warning(`Bỏ qua ${skipped.length} lượt: ${skipped.join("; ")}`);
    return true;
  }

  const weekLink = (date: string, label: string) => (
    <Button variant="outline" asChild>
      <Link href={`/ban-tru/truc?tuan=${date}`}>{label}</Link>
    </Button>
  );

  const flagged = day
    ? duties.filter((duty) => duty.date === day.date && duty.warnings.length > 0).length
    : 0;

  return (
    <>
      <PageHeader
        title="Lịch trực bán trú"
        description={`Tuần từ ${formatDate(monday)} đến ${formatDate(dates[5])}`}
        actions={
          <>
            {weekLink(addDays(monday, -7), "Tuần trước")}
            {weekLink(today, "Tuần này")}
            {weekLink(addDays(monday, 7), "Tuần sau")}
            <Button
              disabled={!hydrated}
              onClick={(event) => {
                returnTo(event.currentTarget);
                setCopying(true);
              }}
            >
              Chép tuần trước
            </Button>
          </>
        }
      />
      {shifts.length === 0 || locations.length === 0 ? (
        <p className="text-muted-foreground">
          Chưa có loại ca hoặc phòng. Vào{" "}
          <Link className="underline" href="/ban-tru/cau-hinh">
            Cấu hình
          </Link>{" "}
          để thêm.
        </p>
      ) : (
        <div className="rounded-lg border">
          <Table className="min-w-[56rem] table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="w-36">Ca và phòng</TableHead>
                {dates.map((date) => (
                  <TableHead key={date} className="h-auto py-2 text-center whitespace-normal">
                    <span className={cn("block", date === today && "font-bold text-primary")}>
                      {weekdayLabel(weekdayOf(date))} {formatDate(date).slice(0, 5)}
                    </span>
                    {holidays[date] ? (
                      <span className="block text-xs font-medium text-destructive">
                        Nghỉ: {holidays[date]}
                      </span>
                    ) : null}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="no-print"
                          disabled={!hydrated || !duties.some((duty) => duty.date === date)}
                          aria-label={`Xác nhận ngày ${formatDate(date)}`}
                          onPointerDown={(event) => returnTo(event.currentTarget)}
                          onKeyDown={(event) => returnTo(event.currentTarget)}
                        >
                          Xác nhận ngày
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent className="w-56">
                        {(["done", "absent", "planned"] as const).map((status) => (
                          <DropdownMenuItem
                            key={status}
                            disabled={
                              (status === "done" && date > today) ||
                              (status !== "planned" && Boolean(holidays[date]))
                            }
                            onSelect={() =>
                              setDay({
                                date,
                                status,
                                expected: duties
                                  .filter((duty) => duty.date === date)
                                  .map((duty) => ({ id: duty.id, status: duty.status })),
                              })
                            }
                          >
                            {DAY_ACTIONS[status].title}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {shifts.map((shift) => (
                <Fragment key={shift.id}>
                  <TableRow className="bg-muted hover:bg-muted">
                    <TableCell colSpan={7} className="font-semibold">
                      {shift.name} ({shift.startTime} - {shift.endTime}), loại{" "}
                      {BOARDING_KIND_LABELS[shift.kind].toLowerCase()}
                    </TableCell>
                  </TableRow>
                  {locations
                    .filter((location) => location.kind === shift.kind)
                    .map((location) => (
                      <TableRow key={location.id} className="hover:bg-transparent">
                        <TableHead scope="row" className="h-auto py-2 align-top whitespace-normal">
                          {location.name}
                        </TableHead>
                        {dates.map((date) => {
                          const people = duties.filter(
                            (duty) =>
                              duty.date === date &&
                              duty.shiftId === shift.id &&
                              duty.locationId === location.id,
                          );
                          const where = `${shift.name}, ${location.name}, ${weekdayLabel(weekdayOf(date))} ${formatDate(date)}`;
                          return (
                            <TableCell
                              key={date}
                              role="group"
                              aria-label={where}
                              data-empty={(people.length === 0 && !holidays[date]) || undefined}
                              className={cn(
                                "space-y-1 border-l p-1.5 align-top whitespace-normal",
                                people.length === 0 && !holidays[date] && "bg-amber-100",
                                holidays[date] && "bg-muted",
                              )}
                            >
                              {holidays[date] ? (
                                <p className="text-center text-xs text-muted-foreground">
                                  Trường nghỉ
                                </p>
                              ) : people.length === 0 ? (
                                <p className="text-center text-xs font-medium text-amber-900">
                                  Chưa có người
                                </p>
                              ) : null}
                              {people.map((duty) => (
                                <DutyChip
                                  key={duty.id}
                                  duty={duty}
                                  future={date > today}
                                  holiday={Boolean(holidays[date])}
                                  disabled={!hydrated}
                                  onOpen={returnTo}
                                  onStatus={(status) =>
                                    duty.status === "done"
                                      ? setLeaving({ duty, status })
                                      : changeStatus(duty, status)
                                  }
                                  onRemove={() =>
                                    report(
                                      removeDuty({ id: duty.id, expected: duty.status }),
                                      `Đã bỏ ${duty.fullName} khỏi ca.`,
                                    )
                                  }
                                />
                              ))}
                              {holidays[date] ? null : (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="no-print w-full"
                                  disabled={!hydrated}
                                  aria-label={`Thêm người: ${where}`}
                                  onClick={(event) => {
                                    returnTo(event.currentTarget);
                                    setCell({ date, shiftId: shift.id, locationId: location.id, title: where });
                                  }}
                                >
                                  <PlusIcon aria-hidden />
                                  Thêm
                                </Button>
                              )}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {cell ? <AddDutyDialog cell={cell} onClose={() => setCell(null)} /> : null}
      {copying ? <CopyWeekDialog week={monday} onClose={() => setCopying(false)} /> : null}
      {leaving ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setLeaving(null)}
          title={`${leaving.status === "absent" ? "Đánh dấu vắng" : "Bỏ xác nhận"}: ${leaving.duty.fullName}?`}
          description={`Lượt đã trực ngày ${formatDate(leaving.duty.date)} có số tiền đã chốt ${formatVnd(leaving.duty.rateVndSnapshot ?? 0)}. Số tiền này sẽ bị xóa.`}
          destructive
          onConfirm={() => changeStatus(leaving.duty, leaving.status)}
        />
      ) : null}
      {day ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDay(null)}
          title={`${DAY_ACTIONS[day.status].title} ${formatDate(day.date)}?`}
          description={
            day.status === "planned"
              ? "Mọi lượt trong ngày trở về chưa xác nhận và bỏ đơn giá đã chốt. Xác nhận lại sẽ lấy đơn giá hiện hành."
              : `Chỉ áp dụng cho lượt chưa xác nhận.${flagged > 0 ? ` Có ${flagged} lượt đang có cảnh báo, hãy kiểm tra trước.` : ""}`
          }
          onConfirm={() => confirmDay(day)}
        />
      ) : null}
    </>
  );
}

function DutyChip({
  duty,
  future,
  holiday,
  disabled,
  onOpen,
  onStatus,
  onRemove,
}: {
  duty: BoardDuty;
  future: boolean;
  holiday: boolean;
  disabled: boolean;
  /** Ghi nhớ ô để trả tiêu điểm sau khi đóng hộp thoại. */
  onOpen: (element: HTMLElement) => void;
  onStatus: (status: DutyStatus) => void;
  onRemove: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        onPointerDown={(event) => onOpen(event.currentTarget)}
        onKeyDown={(event) => onOpen(event.currentTarget)}
        disabled={disabled}
        className={cn(
          "block w-full rounded-md border px-1.5 py-1 text-left text-xs",
          STATUS_STYLES[duty.status],
        )}
      >
        <span className="font-medium">{duty.fullName}</span>
        {duty.status !== "planned" ? (
          <span className="flex items-center gap-1">
            {duty.status === "done" ? (
              <CheckIcon aria-hidden className="size-3" />
            ) : (
              <XIcon aria-hidden className="size-3" />
            )}
            {DUTY_STATUS_LABELS[duty.status]}
          </span>
        ) : null}
        {duty.warnings.map((warning) => (
          <span key={warning} className="mt-0.5 flex gap-1 text-destructive">
            <TriangleAlertIcon aria-hidden className="size-3 shrink-0" />
            {warning}
          </span>
        ))}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-56">
        {duty.status !== "done" ? (
          <DropdownMenuItem disabled={holiday || future} onSelect={() => onStatus("done")}>
            {holiday ? "Đã trực (trường nghỉ)" : future ? "Đã trực (chưa tới ngày)" : "Đã trực"}
          </DropdownMenuItem>
        ) : null}
        {duty.status !== "absent" ? (
          <DropdownMenuItem disabled={holiday} onSelect={() => onStatus("absent")}>
            {holiday ? "Vắng (trường nghỉ)" : "Vắng"}
          </DropdownMenuItem>
        ) : null}
        {duty.status !== "planned" ? (
          <DropdownMenuItem onSelect={() => onStatus("planned")}>Bỏ xác nhận</DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" disabled={duty.status === "done"} onSelect={onRemove}>
          {duty.status === "done" ? "Bỏ khỏi ca (bỏ xác nhận trước)" : "Bỏ khỏi ca"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
