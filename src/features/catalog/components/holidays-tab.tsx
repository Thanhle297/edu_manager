"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormDialog, ReturnFocus } from "@/components/form-kit";
import { TextField } from "@/components/text-field";
import { diffDays, formatDate } from "@/domain";

import { deleteHoliday, saveHoliday } from "../actions";
import type { HolidayRow, SchoolYearRow } from "../queries";
import { holidaySchema } from "../schemas";
import { SimpleCatalog } from "./simple-catalog";

function HolidayForm({
  row,
  year,
  onClose,
}: {
  row: HolidayRow | null;
  year: SchoolYearRow;
  onClose: () => void;
}) {
  const form = useForm({
    resolver: zodResolver(holidaySchema),
    defaultValues: {
      id: row?.id ?? null,
      schoolYearId: year.id,
      name: row?.name ?? "",
      fromDate: row?.fromDate ?? "",
      toDate: row?.toDate ?? "",
    },
  });
  const { errors } = form.formState;
  return (
    <FormDialog
      title={row ? "Sửa ngày nghỉ" : "Thêm ngày nghỉ"}
      description="Nghỉ một ngày thì chọn Từ ngày và Đến ngày giống nhau."
      form={form}
      action={saveHoliday}
      success="Đã lưu ngày nghỉ."
      onClose={onClose}
    >
      <TextField
        label="Tên ngày nghỉ"
        autoComplete="off"
        error={errors.name?.message}
        registration={form.register("name")}
      />
      <TextField
        label="Từ ngày"
        type="date"
        min={year.startDate}
        max={year.endDate}
        error={errors.fromDate?.message}
        registration={form.register("fromDate")}
      />
      <TextField
        label="Đến ngày"
        type="date"
        min={year.startDate}
        max={year.endDate}
        error={errors.toDate?.message}
        registration={form.register("toDate")}
      />
    </FormDialog>
  );
}

/** Máy chủ hỏi lại khi những ngày đó đang có dữ liệu sắp được tính trở lại. */
function HolidayDeleteDialog({ row, onClose }: { row: HolidayRow; onClose: () => void }) {
  const [question, setQuestion] = useState<string | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  return (
    <ReturnFocus>
      <ConfirmDialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={`Xóa ngày nghỉ ${row.name}?`}
        description={
          <>
            {question ?? "Những ngày này sẽ được tính lại như ngày thường."}
            {reason ? (
              <span role="alert" className="mt-2 block font-medium text-destructive">
                {reason}
              </span>
            ) : null}
          </>
        }
        confirmLabel={question ? "Vẫn xóa" : "Xóa"}
        destructive
        onConfirm={async () => {
          setReason(null);
          const result = await deleteHoliday({ id: row.id, confirmed: question !== null });
          if (!result.ok) {
            if (result.fieldErrors?.confirm) setQuestion(result.fieldErrors.confirm);
            else setReason(result.message);
            return false;
          }
          toast.success(`Đã xóa ngày nghỉ ${row.name}.`);
          return true;
        }}
      />
    </ReturnFocus>
  );
}

export function HolidaysTab({ rows, year }: { rows: HolidayRow[]; year: SchoolYearRow }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Năm học {year.name} ({formatDate(year.startDate)} - {formatDate(year.endDate)}). Ngày nghỉ
        không có tiết dạy, không trực, không điểm danh và không tính suất ăn.
      </p>
      <SimpleCatalog
        rows={rows}
        noun="ngày nghỉ"
        nameOf={(row) => row.name}
        emptyMessage="Năm học này chưa có ngày nghỉ."
        columns={[
          { key: "name", header: "Tên ngày nghỉ", cell: (row) => row.name },
          { key: "from", header: "Từ ngày", cell: (row) => formatDate(row.fromDate) },
          { key: "to", header: "Đến ngày", cell: (row) => formatDate(row.toDate) },
          { key: "days", header: "Số ngày", cell: (row) => diffDays(row.fromDate, row.toDate) + 1 },
        ]}
        renderForm={(row, onClose) => <HolidayForm row={row} year={year} onClose={onClose} />}
        renderDelete={(row, onClose) => <HolidayDeleteDialog row={row} onClose={onClose} />}
      />
    </div>
  );
}
