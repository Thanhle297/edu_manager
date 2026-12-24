"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { TextField } from "@/features/auth/components/text-field";
import { formatDate, isValidDate, weekdayLabel } from "@/domain";

import { saveEnrollment } from "../actions";
import { planEnrollment } from "../enrollment-rules";
import type { StudentDetail } from "../queries";
import { enrollmentSchema, type EnrollmentValues } from "../schemas";
import { NativeSelect } from "./native-select";

const WEEKDAYS = [2, 3, 4, 5, 6, 7, 8];

export function EnrollmentDialog({
  detail,
  values,
  onClose,
}: {
  detail: StudentDetail;
  values: EnrollmentValues;
  onClose: () => void;
}) {
  const id = useId();
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<EnrollmentValues>({
    resolver: zodResolver(enrollmentSchema),
    defaultValues: values,
  });
  const { errors, isSubmitting } = form.formState;
  const [fromDate, toDate] = useWatch({ control: form.control, name: ["fromDate", "toDate"] });

  // Báo trước điều máy chủ sẽ làm; máy chủ vẫn kiểm tra lại.
  const plan =
    isValidDate(fromDate) && (toDate === "" || isValidDate(toDate))
      ? planEnrollment(detail.enrollments, { fromDate, toDate: toDate || null }, values.id)
      : null;

  const submit = form.handleSubmit(async (input) => {
    setFailure(null);
    try {
      const result = await saveEnrollment(input);
      if (!result.ok) {
        setFailure(result.message);
        return;
      }
      const { closedAt, warnings } = result.data;
      toast.success(
        closedAt
          ? `Đã lưu. Đăng ký cũ kết thúc ngày ${formatDate(closedAt)}.`
          : "Đã lưu đăng ký.",
      );
      for (const warning of warnings) toast.warning(warning);
      onClose();
    } catch {
      setFailure("Không kết nối được tới máy chủ. Vui lòng thử lại.");
    }
  });

  const roomSelect = (name: "mealLocationId" | "sleepLocationId", kind: "an" | "ngu", label: string, none: string) => (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        <Field>
          <FieldLabel htmlFor={`${id}-${name}`}>{label}</FieldLabel>
          <NativeSelect
            id={`${id}-${name}`}
            value={field.value ?? ""}
            onChange={(event) => field.onChange(event.target.value ? Number(event.target.value) : null)}
          >
            <option value="">{none}</option>
            {detail.locations
              .filter((room) => room.kind === kind)
              .map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
          </NativeSelect>
          {errors[name] ? <FieldError>{errors[name].message}</FieldError> : null}
        </Field>
      )}
    />
  );

  return (
    <Dialog open onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{values.id === null ? "Đăng ký bán trú" : "Sửa đăng ký"}</DialogTitle>
        </DialogHeader>
        <form method="post" noValidate onSubmit={submit}>
          <FieldGroup>
            <div className="grid grid-cols-2 gap-3">
              <TextField label="Từ ngày" type="date" error={errors.fromDate?.message} registration={form.register("fromDate")} />
              <TextField
                label="Đến ngày"
                type="date"
                description="Để trống là chưa hạn."
                error={errors.toDate?.message}
                registration={form.register("toDate")}
              />
            </div>
            <Controller
              control={form.control}
              name="weekdays"
              render={({ field }) => (
                <fieldset>
                  <legend className="mb-1 text-sm font-medium">Các thứ ăn bán trú</legend>
                  <div className="flex flex-wrap gap-x-4">
                    {WEEKDAYS.map((day) => (
                      <label key={day} className="flex min-h-9 items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="size-4 accent-primary"
                          checked={field.value.includes(day)}
                          onChange={(event) =>
                            field.onChange(
                              event.target.checked
                                ? [...field.value, day]
                                : field.value.filter((item) => item !== day),
                            )
                          }
                        />
                        {weekdayLabel(day)}
                      </label>
                    ))}
                  </div>
                  {errors.weekdays ? <FieldError>{errors.weekdays.message}</FieldError> : null}
                </fieldset>
              )}
            />
            {roomSelect("mealLocationId", "an", "Phòng ăn", "Chưa xếp phòng ăn")}
            {roomSelect("sleepLocationId", "ngu", "Phòng ngủ", "Không ngủ lại")}
            <TextField label="Ghi chú ăn kiêng" error={errors.dietNote?.message} registration={form.register("dietNote")} />
            {plan && !plan.ok ? <p className="text-sm text-destructive">{plan.reason}</p> : null}
            {plan?.ok && plan.close.length > 0 ? (
              <p role="status" className="text-sm text-amber-700">
                Đăng ký đang mở sẽ tự kết thúc ngày {formatDate(plan.close[0].toDate)}, được thay bằng
                đăng ký mới này.
                {toDate ? ` Sau ngày ${formatDate(toDate)} em sẽ không còn đăng ký bán trú.` : ""}
              </p>
            ) : null}
            {plan?.ok && plan.replace !== null ? (
              <p role="status" className="text-sm text-amber-700">
                Đã có đăng ký bắt đầu cùng ngày: đăng ký đó sẽ được cập nhật.
              </p>
            ) : null}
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
