"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";

import { TextField } from "@/features/auth/components/text-field";

import { deleteSubject, saveSubject } from "../actions";
import type { SubjectRow } from "../queries";
import { subjectSchema } from "../schemas";
import { FormDialog } from "./form-kit";
import { SimpleCatalog } from "./simple-catalog";

function SubjectForm({ row, onClose }: { row: SubjectRow | null; onClose: () => void }) {
  const form = useForm({
    resolver: zodResolver(subjectSchema),
    defaultValues: {
      id: row?.id ?? null,
      code: row?.code ?? "",
      name: row?.name ?? "",
      shortName: row?.shortName ?? "",
      color: row?.color ?? "#2563eb",
    },
  });
  const { errors } = form.formState;
  return (
    <FormDialog
      title={row ? "Sửa môn" : "Thêm môn"}
      form={form}
      action={saveSubject}
      success="Đã lưu môn."
      onClose={onClose}
    >
      <TextField
        label="Mã môn"
        autoComplete="off"
        error={errors.code?.message}
        registration={form.register("code")}
      />
      <TextField
        label="Tên môn"
        autoComplete="off"
        error={errors.name?.message}
        registration={form.register("name")}
      />
      <TextField
        label="Tên ngắn"
        autoComplete="off"
        error={errors.shortName?.message}
        registration={form.register("shortName")}
      />
      <TextField
        label="Màu"
        type="color"
        className="w-20 p-1"
        error={errors.color?.message}
        registration={form.register("color")}
      />
    </FormDialog>
  );
}

export function SubjectsTab({ rows }: { rows: SubjectRow[] }) {
  return (
    <SimpleCatalog
      rows={rows}
      noun="môn"
      nameOf={(row) => row.name}
      remove={deleteSubject}
      columns={[
        { key: "code", header: "Mã", cell: (row) => row.code, searchValue: (row) => row.code },
        { key: "name", header: "Tên môn", cell: (row) => row.name, searchValue: (row) => row.name },
        { key: "short", header: "Tên ngắn", cell: (row) => row.shortName },
        {
          key: "color",
          header: "Màu",
          cell: (row) => (
            <span
              role="img"
              aria-label={`Màu ${row.color}`}
              className="inline-block size-5 rounded border align-middle"
              style={{ backgroundColor: row.color }}
            />
          ),
        },
      ]}
      renderForm={(row, onClose) => <SubjectForm row={row} onClose={onClose} />}
    />
  );
}
