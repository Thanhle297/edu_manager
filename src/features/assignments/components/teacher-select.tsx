"use client";

import { useId } from "react";

import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatPeriods } from "@/domain";

import type { TeacherRow } from "../queries";

/** "vượt 4 tiết", "thiếu 3 tiết" kèm số tiết đang dạy tại ngày xem. */
export function teacherLabel({ fullName, workload }: TeacherRow): string {
  return `${fullName} (${formatPeriods(workload.totalPeriods)} tiết, ${workload.statusLabel})`;
}

/**
 * GV đang hoạt động để giao dạy môn `subjectId`: mặc định chỉ người có chuyên môn môn đó. `keep` luôn có
 * trong danh sách, `exclude` thì không.
 */
export function teacherChoices(
  teachers: readonly TeacherRow[],
  {
    subjectId,
    showAll,
    keep,
    exclude,
  }: { subjectId: number; showAll: boolean; keep?: number; exclude?: number },
): TeacherRow[] {
  return teachers.filter(
    (teacher) =>
      teacher.id !== exclude &&
      (teacher.id === keep ||
        (teacher.active && (showAll || teacher.subjectIds.includes(subjectId)))),
  );
}

export function TeacherSelect({
  label,
  teachers,
  value,
  onChange,
  placeholder = "Chọn giáo viên",
  noneLabel,
  error,
  disabled,
  ref,
}: {
  label: string;
  teachers: readonly TeacherRow[];
  value: number | null;
  onChange: (value: number | null) => void;
  placeholder?: string;
  noneLabel?: string;
  error?: string;
  disabled?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
}) {
  const id = useId();
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        value={value === null ? (noneLabel ? "none" : "") : String(value)}
        onValueChange={(next) => onChange(next === "none" ? null : Number(next))}
        disabled={disabled}
      >
        <SelectTrigger
          id={id}
          ref={ref}
          className="w-full"
          aria-invalid={error ? true : undefined}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent position="popper">
          {noneLabel ? <SelectItem value="none">{noneLabel}</SelectItem> : null}
          {teachers.map((teacher) => (
            <SelectItem key={teacher.id} value={String(teacher.id)}>
              {teacherLabel(teacher)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {teachers.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Chưa có giáo viên nào có chuyên môn môn này.
        </p>
      ) : null}
      {error ? <FieldError>{error}</FieldError> : null}
    </Field>
  );
}
