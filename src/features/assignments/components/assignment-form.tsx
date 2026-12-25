"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { Controller, useForm, type Path } from "react-hook-form";
import { toast } from "sonner";

import { CheckboxField } from "@/components/form-kit";
import { TextField } from "@/components/text-field";

import { createAssignment, updateAssignment } from "../actions";
import { seenOf, type AssignmentRow } from "../board";
import type { AssignmentBoard } from "../queries";
import { createSchema, updateSchema } from "../schemas";
import { FormShell, useAsking } from "./asking";
import { teacherChoices, TeacherSelect } from "./teacher-select";

export type FormTarget =
  | { mode: "create"; classId: number; subjectId: number; seen: string; periods: number }
  | { mode: "edit"; row: AssignmentRow };

interface Values {
  staffId: number;
  periodsPerWeek: number;
  fromDate: string | null;
  toDate: string | null;
}

export function AssignmentForm({
  board,
  target,
  title,
  onClose,
}: {
  board: AssignmentBoard;
  target: FormTarget;
  title: string;
  onClose: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const editing = target.mode === "edit" ? target.row : null;
  const subjectId = target.mode === "edit" ? target.row.subjectId : target.subjectId;
  // Giữ trạng thái lúc mở biểu mẫu: trang được làm mới giữa chừng thì máy chủ vẫn phát hiện ra.
  const [fixed] = useState(() =>
    target.mode === "edit"
      ? { id: target.row.id, seen: seenOf(target.row), confirmed: null }
      : {
          semesterId: board.semester.id,
          classId: target.classId,
          subjectId: target.subjectId,
          seen: target.seen,
        },
  );

  const form = useForm<Values>({
    // Hai lược đồ chỉ khác các trường ẩn đi kèm trong `fixed`.
    resolver: zodResolver(editing ? updateSchema : createSchema) as never,
    defaultValues: {
      ...fixed,
      staffId: editing?.staffId,
      periodsPerWeek: target.mode === "create" ? target.periods : target.row.periodsPerWeek,
      fromDate: editing?.fromDate ?? "",
      toDate: editing?.toDate ?? "",
    } as Partial<Values>,
  });

  const { submit, failure, saving, dialog } = useAsking<Values, undefined>(
    async (values) => {
      const result = await (editing ? updateAssignment(values) : createAssignment(values));
      if (!result.ok) {
        for (const name of ["staffId", "periodsPerWeek", "fromDate", "toDate"] as Path<Values>[]) {
          const message = result.fieldErrors?.[name];
          if (message) form.setError(name, { message });
        }
      }
      return result;
    },
    () => {
      toast.success(editing ? "Đã lưu phân công." : "Đã thêm phân công.");
      onClose();
    },
    "Vẫn lưu",
  );

  const { errors } = form.formState;
  const fieldNames = ["staffId", "periodsPerWeek", "fromDate", "toDate"];
  const shownAtField = Object.keys(failure?.fieldErrors ?? {}).some((name) =>
    fieldNames.includes(name),
  );
  const dates = { type: "date", min: board.semester.startDate, max: board.semester.endDate };

  return (
    <>
      <FormShell
        title={title}
        description={
          editing
            ? 'Sửa ở đây là sửa nhầm cho cả thời gian phân công. Giáo viên đổi giữa học kỳ thì dùng "Đổi giáo viên từ ngày".'
            : "Để trống ngày là từ đầu, đến hết học kỳ."
        }
        failure={failure && !shownAtField ? failure.message : null}
        saving={saving}
        submitLabel="Lưu"
        onSubmit={form.handleSubmit((values) => submit(values))}
        onClose={onClose}
      >
        <Controller
          control={form.control}
          name="staffId"
          render={({ field }) => (
            <TeacherSelect
              ref={field.ref}
              label="Giáo viên"
              teachers={teacherChoices(board.teachers, {
                subjectId,
                showAll,
                keep: field.value ?? editing?.staffId,
              })}
              value={field.value ?? null}
              onChange={field.onChange}
              error={errors.staffId?.message}
            />
          )}
        />
        <CheckboxField label="Hiện mọi giáo viên" checked={showAll} onChange={setShowAll} />
        <TextField
          label="Số tiết mỗi tuần"
          type="number"
          step="0.5"
          min="0.5"
          error={errors.periodsPerWeek?.message}
          registration={form.register("periodsPerWeek", { valueAsNumber: true })}
        />
        <TextField
          label="Từ ngày"
          {...dates}
          error={errors.fromDate?.message}
          registration={form.register("fromDate")}
        />
        <TextField
          label="Đến ngày"
          {...dates}
          error={errors.toDate?.message}
          registration={form.register("toDate")}
        />
      </FormShell>
      {dialog}
    </>
  );
}
