"use client";

import { CalendarClockIcon, CircleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";

import { listTimetableIssues, type TimetableIssue } from "@/domain";

import type { SheetData } from "../grid-model";
import { issueText } from "../issue-text";

/**
 * Lỗi phải sửa, phân công kết thúc giữa chừng và tiết chưa xếp của cả bản; mỗi dòng dẫn tới lớp liên quan.
 */
export function IssueList({
  data,
  draft,
  hrefOfClass,
  onOpenClass,
}: {
  data: SheetData;
  draft: boolean;
  hrefOfClass: (classId: number) => string;
  onOpenClass: (classId: number) => void;
}) {
  const issues = useMemo(() => listTimetableIssues(data), [data]);
  const errors = issues.filter((issue) => issue.severity === "error");
  const ending = issues.filter((issue) => issue.code === "assignment_ending");
  const unplaced = issues.filter((issue) => issue.code === "under_assigned");
  const classOfAssignment = new Map(data.assignments.map((item) => [item.id, item.classId]));

  const line = (issue: TimetableIssue) => {
    const classId =
      classOfAssignment.get(issue.assignmentId ?? 0) ??
      data.slots.find((slot) => slot.id === issue.slotIds[0])?.classId;
    return (
      <li key={`${issue.code}-${issue.assignmentId}-${issue.slotIds.join("-")}`}>
        {classId === undefined ? (
          issueText(issue, data)
        ) : (
          <Link
            href={hrefOfClass(classId)}
            scroll={false}
            className="underline-offset-4 hover:underline"
            onNavigate={(event) => {
              event.preventDefault();
              onOpenClass(classId);
            }}
          >
            {issueText(issue, data)}
          </Link>
        )}
      </li>
    );
  };

  if (issues.length === 0) {
    return (
      <p className="no-print text-sm text-muted-foreground">
        Bản này đã xếp đủ số tiết và không có lỗi.
      </p>
    );
  }
  return (
    <div className="no-print space-y-3 text-sm">
      {errors.length > 0 ? (
        <section className="rounded-lg border border-destructive/50 p-3">
          <h3 className="flex items-center gap-2 font-medium text-destructive">
            <CircleAlertIcon aria-hidden className="size-4" />
            {draft
              ? `${errors.length} lỗi phải sửa trước khi công bố`
              : `${errors.length} lỗi, muốn sửa thì nhân bản rồi công bố bản thay thế`}
          </h3>
          <ul className="mt-2 space-y-1">{errors.map(line)}</ul>
        </section>
      ) : null}
      {ending.length > 0 ? (
        <section className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">
          <h3 className="flex items-center gap-2 font-medium">
            <CalendarClockIcon aria-hidden className="size-4" />
            {ending.length} phân công kết thúc giữa thời gian áp dụng, cần công bố bản mới khi đó
          </h3>
          <ul className="mt-2 space-y-1">{ending.map(line)}</ul>
        </section>
      ) : null}
      {unplaced.length > 0 ? (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer font-medium">
            Tiết chưa xếp của cả trường: {unplaced.length} phân công
          </summary>
          <ul className="mt-2 max-h-80 space-y-1 overflow-y-auto">{unplaced.map(line)}</ul>
        </details>
      ) : null}
    </div>
  );
}
