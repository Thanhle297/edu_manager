"use client";

import { useState } from "react";

import { formatPeriods, isAssignmentActive } from "@/domain";
import { cn } from "@/lib/utils";

import type { ReplaceResult } from "../actions";
import { classSubjectKey, nextChange, shortDate } from "../board";
import type { AssignmentBoard } from "../queries";
import { CellDialog } from "./cell-dialog";

const headCell = "border-r border-b bg-muted px-1.5 py-1.5 text-left font-medium";

/** Lưới lớp x môn tại ngày đang xem. */
export function ClassTab({
  board,
  onReplaced,
}: {
  board: AssignmentBoard;
  onReplaced: (result: ReplaceResult) => void;
}) {
  const [selected, setSelected] = useState<{ classId: number; subjectId: number } | null>(null);
  const under = board.coverage.filter((item) => item.status === "under").length;
  const over = board.coverage.filter((item) => item.status === "over").length;
  const coverage = new Map(
    board.coverage.map((item) => [classSubjectKey(item.classId, item.subjectId), item]),
  );
  const names = new Map(board.teachers.map((teacher) => [teacher.id, teacher.fullName]));

  if (board.classes.length === 0 || board.subjects.length === 0) {
    return <p className="text-muted-foreground">Chưa có lớp hoặc môn học nào.</p>;
  }

  return (
    <div className="space-y-4">
      <p role="status" className="text-sm font-medium">
        {under === 0 && over === 0
          ? "Mọi lớp đủ tiết theo chương trình tại ngày đang xem."
          : `Tại ngày đang xem: ${under} ô thiếu tiết, ${over} ô thừa tiết.`}
      </p>
      {board.changes.length > 0 ? (
        <details className="no-print rounded-lg border px-3 py-2 text-sm">
          <summary className="cursor-pointer font-medium">
            {board.changes.length} khoảng thời gian thiếu hoặc thừa tiết trong cả học kỳ
          </summary>
          <ul className="mt-2 max-h-60 list-disc space-y-1 overflow-y-auto pl-5">
            {board.changes.map((change) => (
              <li key={`${classSubjectKey(change.classId, change.subjectId)}-${change.fromDate}`}>
                {change.message}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="max-h-[75dvh] overflow-auto rounded-lg border print:max-h-none print:overflow-visible">
        <table aria-label="Phân công theo lớp" className="w-full border-separate border-spacing-0 text-xs">
          <thead>
            <tr>
              <th scope="col" className={cn(headCell, "sticky top-0 left-0 z-20 print:static")}>
                Lớp
              </th>
              {board.subjects.map((subject) => (
                <th
                  key={subject.id}
                  scope="col"
                  title={subject.name}
                  className={cn(headCell, "sticky top-0 z-10 print:static")}
                >
                  {subject.shortName}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {board.classes.map((room) => (
              <tr key={room.id}>
                <th scope="row" className={cn(headCell, "sticky left-0 z-10 print:static")}>
                  {room.name}
                </th>
                {board.subjects.map((subject) => {
                  const rows = board.assignments.filter(
                    (row) => row.classId === room.id && row.subjectId === subject.id,
                  );
                  const active = rows.filter((row) => isAssignmentActive(row, board.date));
                  const item = coverage.get(classSubjectKey(room.id, subject.id));
                  const change = nextChange(rows, board.date, board.semester.endDate);
                  const outside = !item?.inCurriculum;
                  return (
                    <td key={subject.id} className="h-px border-r border-b p-0 align-top">
                      <button
                        type="button"
                        data-cell={`${room.name}|${subject.shortName}`}
                        aria-label={[
                          `Lớp ${room.name}, môn ${subject.name}`,
                          active
                            .map(
                              (row) =>
                                `${names.get(row.staffId)} ${formatPeriods(row.periodsPerWeek)} tiết`,
                            )
                            .join(", ") || (outside ? "không có trong chương trình" : "chưa có giáo viên"),
                          item && item.status !== "met"
                            ? `${item.status === "under" ? "thiếu" : "thừa"} ${formatPeriods(Math.abs(item.difference))} tiết`
                            : null,
                          change ? `thay đổi từ ${shortDate(change)}` : null,
                        ]
                          .filter(Boolean)
                          .join("; ")}
                        onClick={() => setSelected({ classId: room.id, subjectId: subject.id })}
                        className={cn(
                          "block h-full min-h-14 w-full min-w-[4.5rem] space-y-1 px-1 py-1 text-left align-top outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset",
                          outside && active.length === 0 && "bg-muted/40 text-muted-foreground",
                          item?.status === "under" && "bg-amber-100 hover:bg-amber-200",
                          item?.status === "over" && "bg-rose-100 hover:bg-rose-200",
                        )}
                      >
                        {active.map((row) => (
                          <span key={row.id} className="block leading-tight">
                            {names.get(row.staffId)}{" "}
                            <span className="font-semibold whitespace-nowrap">
                              {formatPeriods(row.periodsPerWeek)}t
                            </span>
                          </span>
                        ))}
                        {active.length === 0 ? (
                          <span className="block text-muted-foreground">-</span>
                        ) : null}
                        {item && item.status !== "met" ? (
                          <span
                            className={cn(
                              "block font-semibold",
                              item.status === "under" ? "text-amber-900" : "text-rose-900",
                            )}
                          >
                            {item.status === "under" ? "▼ Thiếu" : "▲ Thừa"}{" "}
                            {formatPeriods(Math.abs(item.difference))}
                          </span>
                        ) : null}
                        {change ? (
                          <span className="block font-medium text-primary">
                            ↻ từ {shortDate(change)}
                          </span>
                        ) : null}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        ▼ thiếu tiết, ▲ thừa tiết so với chương trình; ↻ phân công thay đổi sau ngày đang xem. Bấm vào ô
        để xem và sửa.
      </p>

      {selected ? (
        <CellDialog
          board={board}
          {...selected}
          onReplaced={(result) => {
            setSelected(null);
            onReplaced(result);
          }}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </div>
  );
}
