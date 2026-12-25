"use client";

import { CircleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";

import { listTimetableIssues, type TimetableIssue } from "@/domain";

import type { SheetData } from "../grid-model";

/** Lỗi phải sửa và tiết chưa xếp của cả bản; mỗi dòng dẫn tới lớp liên quan. */
export function IssueList({
  data,
  hrefOfClass,
  onOpenClass,
}: {
  data: SheetData;
  hrefOfClass: (classId: number) => string;
  onOpenClass: (classId: number) => void;
}) {
  const issues = useMemo(() => listTimetableIssues(data), [data]);
  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity === "warning");
  const classOfAssignment = new Map(data.assignments.map((item) => [item.id, item.classId]));

  const line = (issue: TimetableIssue) => {
    const classId =
      classOfAssignment.get(issue.assignmentId ?? 0) ??
      data.slots.find((slot) => slot.id === issue.slotIds[0])?.classId;
    return (
      <li key={`${issue.code}-${issue.assignmentId}-${issue.slotIds.join("-")}`}>
        {classId === undefined ? (
          issue.message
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
            {issue.message}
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
            {errors.length} lỗi phải sửa trước khi công bố
          </h3>
          <ul className="mt-2 space-y-1">{errors.map(line)}</ul>
        </section>
      ) : null}
      {warnings.length > 0 ? (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer font-medium">
            Tiết chưa xếp của cả trường: {warnings.length} phân công
          </summary>
          <ul className="mt-2 max-h-80 space-y-1 overflow-y-auto">{warnings.map(line)}</ul>
        </details>
      ) : null}
    </div>
  );
}
