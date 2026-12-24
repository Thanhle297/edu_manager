"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";

import { TextField } from "@/features/auth/components/text-field";

import { deleteClass, saveClass } from "../actions";
import type { ClassRow } from "../queries";
import { classSchema, GRADES } from "../schemas";
import { FormDialog, SelectField } from "./form-kit";
import { SimpleCatalog } from "./simple-catalog";

function ClassForm({
  row,
  schoolYearId,
  onClose,
}: {
  row: ClassRow | null;
  schoolYearId: number;
  onClose: () => void;
}) {
  const form = useForm({
    resolver: zodResolver(classSchema),
    defaultValues: {
      id: row?.id ?? null,
      schoolYearId,
      grade: row?.grade ?? 6,
      name: row?.name ?? "",
      room: row?.room ?? "",
    },
  });
  const { errors } = form.formState;
  return (
    <FormDialog
      title={row ? "Sửa lớp" : "Thêm lớp"}
      form={form}
      action={saveClass}
      success="Đã lưu lớp."
      onClose={onClose}
    >
      <SelectField
        control={form.control}
        name="grade"
        label="Khối"
        numeric
        options={GRADES.map((grade) => ({ value: grade, label: `Khối ${grade}` }))}
      />
      <TextField
        label="Tên lớp"
        autoComplete="off"
        error={errors.name?.message}
        registration={form.register("name")}
      />
      <TextField
        label="Phòng"
        autoComplete="off"
        error={errors.room?.message}
        registration={form.register("room")}
      />
    </FormDialog>
  );
}

export function ClassesTab({ rows, schoolYearId }: { rows: ClassRow[]; schoolYearId: number }) {
  return (
    <SimpleCatalog
      rows={rows}
      noun="lớp"
      nameOf={(row) => row.name}
      remove={deleteClass}
      emptyMessage="Năm học này chưa có lớp."
      columns={[
        { key: "name", header: "Tên lớp", cell: (row) => row.name, searchValue: (row) => row.name },
        { key: "grade", header: "Khối", cell: (row) => row.grade },
        { key: "room", header: "Phòng", cell: (row) => row.room ?? "-" },
      ]}
      renderForm={(row, onClose) => (
        <ClassForm row={row} schoolYearId={schoolYearId} onClose={onClose} />
      )}
    />
  );
}
