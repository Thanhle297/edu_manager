"use client";

import { useState } from "react";
import { toast } from "sonner";

import { ReturnFocus } from "@/components/form-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDate, formatPeriods } from "@/domain";

import { deleteAssignment, type ReplaceResult } from "../actions";
import {
  cellDigest,
  rangeLabel,
  seenOf,
  STATE_LABELS,
  stateAt,
  type AssignmentRow,
} from "../board";
import type { AssignmentBoard } from "../queries";
import { ConfirmActionDialog } from "./asking";
import { AssignmentForm } from "./assignment-form";
import { ReplaceDialog } from "./replace-dialog";

type Open = { mode: "create" } | { mode: "edit" | "replace" | "delete"; row: AssignmentRow };

/** Mọi phân công của một lớp-môn trong học kỳ. */
export function CellDialog({
  board,
  classId,
  subjectId,
  onReplaced,
  onClose,
}: {
  board: AssignmentBoard;
  classId: number;
  subjectId: number;
  onReplaced: (result: ReplaceResult) => void;
  onClose: () => void;
}) {
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const room = board.classes.find((item) => item.id === classId)!;
  const subject = board.subjects.find((item) => item.id === subjectId)!;
  const rows = board.assignments.filter(
    (row) => row.classId === classId && row.subjectId === subjectId,
  );
  const coverage = board.coverage.find(
    (item) => item.classId === classId && item.subjectId === subjectId,
  );
  const required =
    board.curriculum.find((item) => item.grade === room.grade && item.subjectId === subjectId)
      ?.periodsPerWeek ?? null;
  const assigned = coverage?.assignedPeriods ?? 0;
  const teacherName = (id: number) =>
    board.teachers.find((teacher) => teacher.id === id)?.fullName ?? `Nhân sự #${id}`;
  const title = `Lớp ${room.name} - ${subject.name}`;

  return (
    <ReturnFocus>
      <Dialog open onOpenChange={(next) => !next && onClose()}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              Tại ngày {formatDate(board.date)}:{" "}
              {required === null
                ? `${formatPeriods(assigned)} tiết/tuần, môn không có trong chương trình khối ${room.grade}.`
                : `đã phân công ${formatPeriods(assigned)}/${formatPeriods(required)} tiết/tuần theo chương trình.`}
              {coverage && coverage.status !== "met" ? (
                <strong className="ml-1 text-destructive">
                  {coverage.status === "under" ? "Thiếu" : "Thừa"}{" "}
                  {formatPeriods(Math.abs(coverage.difference))} tiết.
                </strong>
              ) : null}
            </DialogDescription>
          </DialogHeader>

          {rows.length === 0 ? (
            <p className="text-muted-foreground">Chưa phân công giáo viên nào.</p>
          ) : (
            <ul aria-label="Các phân công trong học kỳ" className="divide-y rounded-lg border">
              {rows.map((row) => {
                const name = teacherName(row.staffId);
                const state = stateAt(row, board.date);
                return (
                  <li key={row.id} className="flex flex-wrap items-center gap-2 p-3">
                    <div className="min-w-48 flex-1">
                      <p className="font-medium">
                        {name} - {formatPeriods(row.periodsPerWeek)} tiết/tuần
                      </p>
                      <p className="text-muted-foreground">
                        {rangeLabel(row)}{" "}
                        <Badge variant={state === "active" ? "secondary" : "outline"}>
                          {STATE_LABELS[state]}
                        </Badge>
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Sửa phân công của ${name}`}
                      onClick={() => setOpen({ mode: "edit", row })}
                    >
                      Sửa
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Đổi giáo viên từ ngày, thay ${name}`}
                      onClick={() => setOpen({ mode: "replace", row })}
                    >
                      Đổi giáo viên từ ngày
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      aria-label={`Xóa phân công của ${name}`}
                      onClick={() => setOpen({ mode: "delete", row })}
                    >
                      Xóa
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          <div>
            <Button onClick={() => setOpen({ mode: "create" })}>Thêm giáo viên</Button>
          </div>

          {open?.mode === "create" || open?.mode === "edit" ? (
            <AssignmentForm
              board={board}
              target={
                open.mode === "edit"
                  ? { mode: "edit", row: open.row }
                  : {
                      mode: "create",
                      classId,
                      subjectId,
                      seen: cellDigest(rows),
                      periods: Math.max(0, (required ?? 0) - assigned) || (required ?? 1),
                    }
              }
              title={`${open.mode === "edit" ? "Sửa phân công" : "Thêm giáo viên"}: ${title}`}
              onClose={close}
            />
          ) : null}
          {open?.mode === "replace" ? (
            <ReplaceDialog
              board={board}
              rows={[open.row]}
              onDone={(result) => {
                close();
                onReplaced(result);
              }}
              onClose={close}
            />
          ) : null}
          {open?.mode === "delete" ? (
            <ConfirmActionDialog
              title="Xóa phân công"
              confirmLabel="Xóa"
              destructive
              send={(confirmed) =>
                deleteAssignment({ id: open.row.id, seen: seenOf(open.row), confirmed })
              }
              onDone={() => {
                toast.success("Đã xóa phân công.");
                close();
              }}
              onClose={close}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </ReturnFocus>
  );
}
