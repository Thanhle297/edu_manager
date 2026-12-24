"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";

import { TextField } from "@/features/auth/components/text-field";

import { deletePeriodTime, savePeriodTime } from "../actions";
import type { PeriodTimeRow } from "../queries";
import { periodTimeSchema, SESSION_LABELS } from "../schemas";
import { FormDialog, SelectField } from "./form-kit";
import { SimpleCatalog } from "./simple-catalog";

const nameOf = (row: PeriodTimeRow) =>
  `${row.period} buổi ${SESSION_LABELS[row.session].toLowerCase()}`;

function PeriodForm({ row, onClose }: { row: PeriodTimeRow | null; onClose: () => void }) {
  const form = useForm({
    resolver: zodResolver(periodTimeSchema),
    defaultValues: {
      id: row?.id ?? null,
      session: row?.session ?? ("S" as const),
      period: row?.period ?? "",
      startTime: row?.startTime ?? "",
      endTime: row?.endTime ?? "",
    },
  });
  const { errors } = form.formState;
  return (
    <FormDialog
      title={row ? "Sửa khung giờ" : "Thêm khung giờ"}
      form={form}
      action={savePeriodTime}
      success="Đã lưu khung giờ."
      onClose={onClose}
    >
      <SelectField
        control={form.control}
        name="session"
        label="Buổi"
        options={Object.entries(SESSION_LABELS).map(([value, label]) => ({ value, label }))}
      />
      <TextField
        label="Tiết"
        inputMode="numeric"
        autoComplete="off"
        error={errors.period?.message}
        registration={form.register("period")}
      />
      <TextField
        label="Giờ bắt đầu"
        type="time"
        error={errors.startTime?.message}
        registration={form.register("startTime")}
      />
      <TextField
        label="Giờ kết thúc"
        type="time"
        error={errors.endTime?.message}
        registration={form.register("endTime")}
      />
    </FormDialog>
  );
}

export function PeriodsTab({ rows }: { rows: PeriodTimeRow[] }) {
  return (
    <SimpleCatalog
      rows={rows}
      noun="tiết"
      nameOf={nameOf}
      remove={deletePeriodTime}
      columns={[
        { key: "session", header: "Buổi", cell: (row) => SESSION_LABELS[row.session] },
        { key: "period", header: "Tiết", cell: (row) => row.period },
        { key: "start", header: "Bắt đầu", cell: (row) => row.startTime },
        { key: "end", header: "Kết thúc", cell: (row) => row.endTime },
      ]}
      renderForm={(row, onClose) => <PeriodForm row={row} onClose={onClose} />}
    />
  );
}
