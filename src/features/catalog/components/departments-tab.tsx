"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";

import { TextField } from "@/features/auth/components/text-field";

import { deleteDepartment, saveDepartment } from "../actions";
import type { DepartmentRow } from "../queries";
import { departmentSchema } from "../schemas";
import { FormDialog } from "./form-kit";
import { SimpleCatalog } from "./simple-catalog";

function DepartmentForm({ row, onClose }: { row: DepartmentRow | null; onClose: () => void }) {
  const form = useForm({
    resolver: zodResolver(departmentSchema),
    defaultValues: { id: row?.id ?? null, name: row?.name ?? "" },
  });
  return (
    <FormDialog
      title={row ? "Sửa tổ" : "Thêm tổ"}
      form={form}
      action={saveDepartment}
      success="Đã lưu tổ."
      onClose={onClose}
    >
      <TextField
        label="Tên tổ"
        autoComplete="off"
        error={form.formState.errors.name?.message}
        registration={form.register("name")}
      />
    </FormDialog>
  );
}

export function DepartmentsTab({ rows }: { rows: DepartmentRow[] }) {
  return (
    <SimpleCatalog
      rows={rows}
      noun="tổ"
      nameOf={(row) => row.name}
      remove={deleteDepartment}
      columns={[{ key: "name", header: "Tên tổ", cell: (row) => row.name }]}
      renderForm={(row, onClose) => <DepartmentForm row={row} onClose={onClose} />}
    />
  );
}
