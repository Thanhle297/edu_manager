"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { TextField } from "@/features/auth/components/text-field";

import { saveStudent } from "../actions";
import type { Option } from "../queries";
import { GENDER_LABELS, studentSchema, type StudentValues } from "../schemas";
import { NativeSelect } from "./native-select";

export function StudentDialog({
  values,
  classes,
  onClose,
  onSaved,
}: {
  values: StudentValues | null;
  classes: Option[];
  onClose: () => void;
  onSaved?: (id: number) => void;
}) {
  const id = useId();
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<StudentValues>({
    resolver: zodResolver(studentSchema),
    defaultValues: values ?? {
      id: null,
      code: "",
      fullName: "",
      birthDate: "",
      gender: "",
      classId: classes[0]?.id,
      parentPhone: "",
    },
  });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async (input) => {
    setFailure(null);
    try {
      const result = await saveStudent(input);
      if (!result.ok) {
        setFailure(result.message);
        return;
      }
      toast.success("Đã lưu học sinh.");
      onSaved?.(result.data.id);
      onClose();
    } catch {
      setFailure("Không kết nối được tới máy chủ. Vui lòng thử lại.");
    }
  });

  return (
    <Dialog open onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{values ? "Sửa học sinh" : "Thêm học sinh"}</DialogTitle>
        </DialogHeader>
        <form method="post" noValidate onSubmit={submit}>
          <FieldGroup>
            <TextField label="Mã học sinh" error={errors.code?.message} registration={form.register("code")} />
            <TextField label="Họ tên" error={errors.fullName?.message} registration={form.register("fullName")} />
            <TextField label="Ngày sinh" type="date" error={errors.birthDate?.message} registration={form.register("birthDate")} />
            <Field>
              <FieldLabel htmlFor={`${id}-gt`}>Giới tính</FieldLabel>
              <NativeSelect id={`${id}-gt`} {...form.register("gender")}>
                <option value="">Chưa rõ</option>
                {Object.entries(GENDER_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-lop`}>Lớp</FieldLabel>
              <NativeSelect id={`${id}-lop`} {...form.register("classId", { valueAsNumber: true })}>
                {classes.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </NativeSelect>
              {errors.classId ? <FieldError>{errors.classId.message}</FieldError> : null}
            </Field>
            <TextField label="Điện thoại phụ huynh" type="tel" error={errors.parentPhone?.message} registration={form.register("parentPhone")} />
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
