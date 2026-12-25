"use client";

import Link from "next/link";
import { useState } from "react";

import { DataTable } from "@/components/data-table";
import { RowActions } from "@/components/form-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/components/use-hydrated";
import { formatDate } from "@/domain";

import type { LeaveRow, StaffOption } from "../queries";
import { leaveSessionLabel } from "../schemas";
import { DeleteLeaveDialog, LeaveForm } from "./leave-form";
import { SectionHeader } from "./section-header";

const KIND_LABELS = { teacher: "Giáo viên", boarding: "Bảo mẫu" } as const;

type Open = { mode: "create" } | { mode: "edit" | "delete"; leave: LeaveRow };

export function LeavesTab({
  rows,
  people,
  filter,
  today,
}: {
  rows: LeaveRow[];
  people: StaffOption[];
  filter: { from: string; to: string; staffId: number | null };
  today: string;
}) {
  const hydrated = useHydrated();
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);

  return (
    <>
      <SectionHeader
        tab="nghi-phep"
        title="Nghỉ phép"
        description={`Đơn nghỉ từ ${formatDate(filter.from)} đến ${formatDate(filter.to)}`}
        actions={
          <Button disabled={!hydrated} onClick={() => setOpen({ mode: "create" })}>
            Ghi nhận nghỉ
          </Button>
        }
      />
      <form
        key={`${filter.from}-${filter.to}-${filter.staffId}`}
        action="/day-thay"
        className="no-print mb-3 flex flex-wrap items-end gap-2 text-sm"
      >
        <input type="hidden" name="tab" value="nghi-phep" />
        <label className="space-y-1">
          <span className="block">Từ ngày</span>
          <Input type="date" name="tu" defaultValue={filter.from} className="w-40" />
        </label>
        <label className="space-y-1">
          <span className="block">Đến ngày</span>
          <Input type="date" name="den" defaultValue={filter.to} className="w-40" />
        </label>
        <label className="space-y-1">
          <span className="block">Người nghỉ</span>
          <select
            name="nguoi"
            defaultValue={filter.staffId ?? ""}
            className="h-8 w-64 rounded-lg border border-input bg-background px-2"
          >
            <option value="">Mọi người</option>
            {people.map((person) => (
              <option key={person.staffId} value={person.staffId}>
                {person.fullName} ({person.code})
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="outline">
          Lọc
        </Button>
      </form>
      <DataTable
        data={rows}
        getRowKey={(row) => row.id}
        searchPlaceholder="Tìm theo tên, mã..."
        emptyMessage="Không có đơn nghỉ nào trong khoảng này."
        columns={[
          {
            key: "person",
            header: "Người nghỉ",
            className: "whitespace-normal",
            cell: (row) => (
              <>
                <span className="font-medium">{row.fullName}</span>{" "}
                <span className="text-muted-foreground">
                  ({row.code}, {KIND_LABELS[row.kind]})
                </span>
              </>
            ),
            searchValue: (row) => `${row.code} ${row.fullName}`,
          },
          {
            key: "dates",
            header: "Thời gian",
            cell: (row) =>
              row.fromDate === row.toDate
                ? formatDate(row.fromDate)
                : `${formatDate(row.fromDate)} - ${formatDate(row.toDate)}`,
          },
          { key: "session", header: "Buổi", cell: (row) => leaveSessionLabel(row.session) },
          {
            key: "reason",
            header: "Lý do",
            className: "max-w-56 whitespace-normal",
            cell: (row) => row.reason ?? "-",
          },
          {
            key: "impact",
            header: "Ảnh hưởng",
            className: "whitespace-normal",
            cell: (row) => <Impact row={row} />,
          },
          {
            key: "actions",
            header: <span className="sr-only">Thao tác</span>,
            cell: (row) => (
              <RowActions
                name={`đơn nghỉ của ${row.fullName} ngày ${formatDate(row.fromDate)}`}
                onEdit={() => setOpen({ mode: "edit", leave: row })}
                onDelete={() => setOpen({ mode: "delete", leave: row })}
              />
            ),
          },
        ]}
      />
      {open?.mode === "delete" ? (
        <DeleteLeaveDialog leave={open.leave} onClose={close} />
      ) : open ? (
        <LeaveForm
          leave={open.mode === "edit" ? open.leave : null}
          people={people}
          today={today}
          onClose={close}
        />
      ) : null}
    </>
  );
}

function Impact({ row }: { row: LeaveRow }) {
  if (row.lessons === 0 && row.duties === 0) return "Không có tiết, ca trực";
  return (
    <>
      <Link
        href={`/day-thay?tab=day-thay&tuan=${row.fromDate}`}
        className="text-primary underline"
      >
        {row.lessons} tiết, {row.duties} ca trực
      </Link>
      {row.uncovered > 0 ? (
        <span className="block font-medium text-destructive">
          {row.uncovered} tiết chưa có người dạy thay
        </span>
      ) : null}
    </>
  );
}
