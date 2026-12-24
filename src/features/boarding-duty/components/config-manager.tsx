"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useState } from "react";
import {
  Controller,
  useForm,
  type Control,
  type FieldValues,
  type Path,
  type UseFormReturn,
} from "react-hook-form";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TextField } from "@/features/auth/components/text-field";
import { useHydrated } from "@/features/auth/components/use-hydrated";
import type { ActionResult } from "@/lib/action";

import { useReturnFocus } from "./use-return-focus";
import { deleteLocation, deleteShift, saveLocation, saveShift } from "../actions";
import type { LocationRow, ShiftRow } from "../queries";
import {
  BOARDING_KIND_LABELS,
  formatVnd,
  locationSchema,
  shiftSchema,
  type LocationValues,
  type ShiftValues,
} from "../schemas";

type OpenDialog =
  | { type: "location"; row: LocationRow | null }
  | { type: "shift"; row: ShiftRow | null }
  | { type: "delete-location"; row: LocationRow }
  | { type: "delete-shift"; row: ShiftRow }
  | null;

export function ConfigManager({
  shifts,
  locations,
}: {
  shifts: ShiftRow[];
  locations: LocationRow[];
}) {
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const hydrated = useHydrated();
  const close = () => setDialog(null);
  const returnTo = useReturnFocus(dialog !== null);
  const open = (next: OpenDialog, event: React.MouseEvent<HTMLElement>) => {
    returnTo(event.currentTarget);
    setDialog(next);
  };

  async function remove(action: (input: unknown) => Promise<ActionResult>, id: number) {
    const result = await action({ id });
    if (!result.ok) {
      toast.error(result.message);
      return false;
    }
    toast.success("Đã xóa.");
    return true;
  }

  const actionsCell = (
    label: string,
    onEdit: (event: React.MouseEvent<HTMLElement>) => void,
    onDelete: (event: React.MouseEvent<HTMLElement>) => void,
  ) => (
    <div className="flex justify-end gap-1">
      <Button variant="outline" size="sm" disabled={!hydrated} aria-label={`Sửa ${label}`} onClick={onEdit}>
        Sửa
      </Button>
      <Button variant="destructive" size="sm" disabled={!hydrated} aria-label={`Xóa ${label}`} onClick={onDelete}>
        Xóa
      </Button>
    </div>
  );

  const shiftColumns: DataTableColumn<ShiftRow>[] = [
    { key: "name", header: "Tên ca", cell: (row) => <span className="font-medium">{row.name}</span> },
    { key: "kind", header: "Loại", cell: (row) => BOARDING_KIND_LABELS[row.kind] },
    { key: "time", header: "Giờ", cell: (row) => `${row.startTime} - ${row.endTime}` },
    { key: "rate", header: "Đơn giá", cell: (row) => formatVnd(row.rateVnd) },
    {
      key: "actions",
      header: <span className="sr-only">Thao tác</span>,
      className: "no-print text-right",
      cell: (row) =>
        actionsCell(
          row.name,
          (event) => open({ type: "shift", row }, event),
          (event) => open({ type: "delete-shift", row }, event),
        ),
    },
  ];
  const locationColumns: DataTableColumn<LocationRow>[] = [
    { key: "name", header: "Tên phòng", cell: (row) => <span className="font-medium">{row.name}</span> },
    { key: "kind", header: "Loại", cell: (row) => BOARDING_KIND_LABELS[row.kind] },
    { key: "capacity", header: "Sức chứa", cell: (row) => row.capacity },
    {
      key: "actions",
      header: <span className="sr-only">Thao tác</span>,
      className: "no-print text-right",
      cell: (row) =>
        actionsCell(
          row.name,
          (event) => open({ type: "location", row }, event),
          (event) => open({ type: "delete-location", row }, event),
        ),
    },
  ];

  return (
    <>
      <PageHeader title="Cấu hình bán trú" description="Loại ca trực, đơn giá và phòng ăn, phòng ngủ." />
      <div className="space-y-8">
        <section aria-labelledby="loai-ca" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id="loai-ca" className="text-lg font-semibold">Loại ca</h2>
            <Button disabled={!hydrated} onClick={(event) => open({ type: "shift", row: null }, event)}>
              Thêm loại ca
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            Đổi đơn giá chỉ áp dụng cho lượt xác nhận từ nay về sau. Lượt đã xác nhận giữ nguyên
            đơn giá lúc xác nhận, nên tiền công cũ không đổi.
          </p>
          <DataTable columns={shiftColumns} data={shifts} getRowKey={(row) => row.id} emptyMessage="Chưa có loại ca nào." />
        </section>
        <section aria-labelledby="phong" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id="phong" className="text-lg font-semibold">Phòng</h2>
            <Button disabled={!hydrated} onClick={(event) => open({ type: "location", row: null }, event)}>
              Thêm phòng
            </Button>
          </div>
          <DataTable columns={locationColumns} data={locations} getRowKey={(row) => row.id} emptyMessage="Chưa có phòng nào." />
        </section>
      </div>

      {dialog?.type === "shift" ? <ShiftDialog row={dialog.row} onClose={close} /> : null}
      {dialog?.type === "location" ? <LocationDialog row={dialog.row} onClose={close} /> : null}
      {dialog?.type === "delete-shift" ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && close()}
          title="Xóa loại ca?"
          description={`Xóa "${dialog.row.name}". Loại ca đã có lượt trực thì không xóa được.`}
          confirmLabel="Xóa"
          destructive
          onConfirm={() => remove(deleteShift, dialog.row.id)}
        />
      ) : null}
      {dialog?.type === "delete-location" ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && close()}
          title="Xóa phòng?"
          description={`Xóa "${dialog.row.name}". Phòng đang được dùng thì không xóa được.`}
          confirmLabel="Xóa"
          destructive
          onConfirm={() => remove(deleteLocation, dialog.row.id)}
        />
      ) : null}
    </>
  );
}

function KindField<T extends FieldValues>({ control }: { control: Control<T> }) {
  const id = useId();
  return (
    <Controller
      control={control}
      name={"kind" as Path<T>}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.error ? true : undefined}>
          <FieldLabel htmlFor={id}>Loại</FieldLabel>
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger id={id} ref={field.ref} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {Object.entries(BOARDING_KIND_LABELS).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {fieldState.error ? <FieldError>{fieldState.error.message}</FieldError> : null}
        </Field>
      )}
    />
  );
}

function FormDialog<T extends FieldValues>({
  title,
  form,
  action,
  onClose,
  children,
}: {
  title: string;
  form: UseFormReturn<T>;
  action: (input: unknown) => Promise<ActionResult>;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const { isSubmitting } = form.formState;
  const submit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      const result = await action(values);
      if (!result.ok) {
        setFailure(result.message);
        return;
      }
      toast.success("Đã lưu.");
      onClose();
    } catch {
      setFailure("Không kết nối được tới máy chủ. Vui lòng thử lại.");
    }
  });
  return (
    <Dialog open onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form method="post" noValidate onSubmit={submit}>
          <FieldGroup>
            {children}
            {failure ? <FieldError>{failure}</FieldError> : null}
            <DialogFooter>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? "Đang lưu..." : "Lưu"}
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ShiftDialog({ row, onClose }: { row: ShiftRow | null; onClose: () => void }) {
  const form = useForm<ShiftValues>({
    resolver: zodResolver(shiftSchema),
    defaultValues: row ?? {
      id: null,
      name: "",
      kind: "an",
      startTime: "11:15",
      endTime: "12:15",
      rateVnd: 0,
    },
  });
  const { errors } = form.formState;
  return (
    <FormDialog title={row ? "Sửa loại ca" : "Thêm loại ca"} form={form} action={saveShift} onClose={onClose}>
      <TextField label="Tên ca" error={errors.name?.message} registration={form.register("name")} />
      <KindField control={form.control} />
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Giờ bắt đầu" type="time" error={errors.startTime?.message} registration={form.register("startTime")} />
        <TextField label="Giờ kết thúc" type="time" error={errors.endTime?.message} registration={form.register("endTime")} />
      </div>
      <TextField
        label="Đơn giá (đồng)"
        type="number"
        min={0}
        step={1000}
        description="Đổi đơn giá không làm đổi tiền của lượt đã xác nhận."
        error={errors.rateVnd?.message}
        registration={form.register("rateVnd", { valueAsNumber: true })}
      />
    </FormDialog>
  );
}

function LocationDialog({ row, onClose }: { row: LocationRow | null; onClose: () => void }) {
  const form = useForm<LocationValues>({
    resolver: zodResolver(locationSchema),
    defaultValues: row ?? { id: null, name: "", kind: "an", capacity: 20 },
  });
  const { errors } = form.formState;
  return (
    <FormDialog title={row ? "Sửa phòng" : "Thêm phòng"} form={form} action={saveLocation} onClose={onClose}>
      <TextField label="Tên phòng" error={errors.name?.message} registration={form.register("name")} />
      <KindField control={form.control} />
      <TextField
        label="Sức chứa"
        type="number"
        min={1}
        error={errors.capacity?.message}
        registration={form.register("capacity", { valueAsNumber: true })}
      />
    </FormDialog>
  );
}
