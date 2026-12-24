"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";

import { FieldError } from "@/components/ui/field";
import { formatPeriods } from "@/domain";
import { TextField } from "@/features/auth/components/text-field";

import { deleteDutyType, saveDutyType } from "../actions";
import type { DutyTypeRow } from "../queries";
import { dutyTypeSchema } from "../schemas";
import { CheckboxField, FormDialog } from "./form-kit";
import { SimpleCatalog } from "./simple-catalog";

function DutyTypeForm({ row, onClose }: { row: DutyTypeRow | null; onClose: () => void }) {
  const form = useForm({
    resolver: zodResolver(dutyTypeSchema),
    defaultValues: {
      id: row?.id ?? null,
      name: row?.name ?? "",
      reduction: row ? formatPeriods(row.reduction) : "",
      isHomeroom: row?.isHomeroom ?? false,
    },
  });
  const { errors } = form.formState;
  return (
    <FormDialog
      title={row ? "Sửa loại kiêm nhiệm" : "Thêm loại kiêm nhiệm"}
      form={form}
      action={saveDutyType}
      success="Đã lưu loại kiêm nhiệm."
      onClose={onClose}
    >
      <TextField
        label="Tên"
        autoComplete="off"
        error={errors.name?.message}
        registration={form.register("name")}
      />
      <TextField
        label="Số tiết giảm mỗi tuần"
        inputMode="decimal"
        autoComplete="off"
        error={errors.reduction?.message}
        registration={form.register("reduction")}
      />
      <Controller
        control={form.control}
        name="isHomeroom"
        render={({ field }) => (
          <CheckboxField
            label="Là chủ nhiệm (phải gắn lớp)"
            checked={field.value}
            onChange={field.onChange}
          />
        )}
      />
      {errors.isHomeroom ? <FieldError>{errors.isHomeroom.message}</FieldError> : null}
    </FormDialog>
  );
}

export function DutyTypesTab({ rows }: { rows: DutyTypeRow[] }) {
  return (
    <SimpleCatalog
      rows={rows}
      noun="kiêm nhiệm"
      nameOf={(row) => row.name}
      remove={deleteDutyType}
      columns={[
        { key: "name", header: "Tên", cell: (row) => row.name },
        { key: "reduction", header: "Tiết giảm", cell: (row) => formatPeriods(row.reduction) },
        { key: "homeroom", header: "Chủ nhiệm", cell: (row) => (row.isHomeroom ? "Có" : "Không") },
      ]}
      renderForm={(row, onClose) => <DutyTypeForm row={row} onClose={onClose} />}
    />
  );
}
