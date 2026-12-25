"use client";

import Link from "next/link";
import { useState } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatPeriods, isAssignmentActive } from "@/domain";
import { cn } from "@/lib/utils";

import type { ReplaceResult } from "../actions";
import type { AssignmentBoard, TeacherRow } from "../queries";
import { ReplaceDialog } from "./replace-dialog";

const ALL = "all";

const STATUS_OPTIONS = [
  [ALL, "Mọi tình trạng"],
  ["under", "Thiếu tiết"],
  ["met", "Đủ tiết"],
  ["over", "Vượt định mức"],
] as const;

const signed = (value: number) => `${value > 0 ? "+" : ""}${formatPeriods(value)}`;

function Filter({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly (readonly [string, string])[];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map(([option, text]) => (
          <SelectItem key={option} value={option}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Tổng tiết và thừa/thiếu của từng giáo viên. */
export function TeacherTab({
  board,
  onReplaced,
}: {
  board: AssignmentBoard;
  onReplaced: (result: ReplaceResult) => void;
}) {
  const [department, setDepartment] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [replacing, setReplacing] = useState<number | null>(null);
  const classNames = new Map(board.classes.map((item) => [item.id, item.name]));
  const subjectNames = new Map(board.subjects.map((item) => [item.id, item.shortName]));
  const departments = new Map(
    board.teachers.flatMap((teacher) =>
      teacher.departmentId === null
        ? []
        : [[String(teacher.departmentId), teacher.departmentName!] as const],
    ),
  );
  /** Phân công còn dạy vào ngày xem hoặc về sau, là những gì giao lại được. */
  const remaining = (staffId: number) =>
    board.assignments.filter(
      (row) => row.staffId === staffId && (row.toDate === null || row.toDate >= board.date),
    );

  const visible = board.teachers.filter(
    (teacher) =>
      (department === ALL || String(teacher.departmentId) === department) &&
      (status === ALL || teacher.workload.status === status),
  );

  const columns: DataTableColumn<TeacherRow>[] = [
    {
      key: "name",
      header: "Giáo viên",
      searchValue: (teacher) => teacher.fullName,
      className: "whitespace-normal",
      cell: ({ id, fullName, active, departmentName, workload }) => (
        <div className="min-w-32">
          <Link href={`/nhan-su/${id}`} className="font-medium text-primary underline">
            {fullName}
          </Link>
          <p className="text-xs text-muted-foreground">
            {departmentName ?? "Chưa có tổ"}
            {active ? "" : ", ngừng hoạt động"}
          </p>
          {workload.warnings.map((warning) => (
            <p key={warning.code} className="text-xs font-medium text-destructive">
              {warning.message}
            </p>
          ))}
        </div>
      ),
    },
    {
      key: "lessons",
      header: "Đang dạy",
      className: "whitespace-normal",
      cell: ({ id }) => {
        const lessons = board.assignments
          .filter((row) => row.staffId === id && isAssignmentActive(row, board.date))
          .sort((a, b) => a.subjectId - b.subjectId || a.classId - b.classId)
          .map(
            (row) =>
              `${subjectNames.get(row.subjectId)} ${classNames.get(row.classId)} (${formatPeriods(row.periodsPerWeek)})`,
          );
        return <div className="min-w-48 text-xs">{lessons.join(", ") || "Chưa có"}</div>;
      },
    },
    {
      key: "total",
      header: "Tiết/tuần",
      cell: ({ workload }) => formatPeriods(workload.totalPeriods),
    },
    {
      key: "quota",
      header: "Định mức",
      cell: ({ workload }) => formatPeriods(workload.standardPeriods),
    },
    {
      key: "reduction",
      header: "Giảm trừ",
      cell: ({ workload }) => formatPeriods(workload.reductionPeriods),
    },
    {
      key: "difference",
      header: "Thừa/thiếu",
      cell: ({ workload }) => (
        <span
          className={cn(
            "font-medium",
            workload.status === "under" && "text-amber-800",
            workload.status === "over" && "text-rose-800",
          )}
        >
          {workload.statusLabel}
        </span>
      ),
    },
    {
      key: "semester",
      header: "Cả học kỳ",
      cell: ({ workload }) => (
        <>
          {formatPeriods(workload.semesterPeriods)} tiết
          <span className="block text-xs text-muted-foreground">
            chênh {signed(workload.semesterDifference)}
          </span>
        </>
      ),
    },
    {
      key: "actions",
      header: <span className="sr-only">Thao tác</span>,
      className: "no-print text-right",
      cell: ({ id, fullName }) =>
        remaining(id).length > 0 ? (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Đổi giáo viên từ ngày cho các lớp của ${fullName}`}
            onClick={() => setReplacing(id)}
          >
            Đổi GV
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-3">
      <div className="no-print flex flex-wrap gap-2">
        <Filter
          label="Lọc theo tổ"
          value={department}
          onChange={setDepartment}
          options={[[ALL, "Mọi tổ"], ...departments]}
        />
        <Filter
          label="Lọc theo tình trạng"
          value={status}
          onChange={setStatus}
          options={STATUS_OPTIONS}
        />
      </div>
      <DataTable
        columns={columns}
        data={visible}
        getRowKey={(teacher) => teacher.id}
        searchPlaceholder="Tìm theo tên giáo viên"
        emptyMessage="Không có giáo viên nào."
      />
      {replacing !== null ? (
        <ReplaceDialog
          board={board}
          rows={remaining(replacing).sort(
            (a, b) => a.subjectId - b.subjectId || a.classId - b.classId,
          )}
          onDone={(result) => {
            setReplacing(null);
            onReplaced(result);
          }}
          onClose={() => setReplacing(null)}
        />
      ) : null}
    </div>
  );
}
