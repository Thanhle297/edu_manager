"use client";

import { useId } from "react";
import { Controller, type UseFormReturn } from "react-hook-form";

import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import type { StaffOption } from "../queries";
import { USER_ROLE_LABELS, type AccountValues } from "../schemas";
import { TextField } from "@/components/text-field";

const NO_STAFF = "none";

type AccountFieldsProps = {
  // Biểu mẫu tạo có thêm ô mật khẩu; phần này chỉ dùng bốn trường chung.
  form: UseFormReturn<AccountValues>;
  staffOptions: StaffOption[];
  onStaffChange?: (person: StaffOption | undefined) => void;
};

export function AccountFields({ form, staffOptions, onStaffChange }: AccountFieldsProps) {
  const id = useId();
  const { errors } = form.formState;

  return (
    <>
      <Controller
        control={form.control}
        name="staffId"
        render={({ field }) => (
          <Field data-invalid={errors.staffId ? true : undefined}>
            <FieldLabel htmlFor={`${id}-nhan-su`}>Nhân sự</FieldLabel>
            <Select
              value={field.value === null ? NO_STAFF : String(field.value)}
              onValueChange={(value) => {
                const staffId = value === NO_STAFF ? null : Number(value);
                field.onChange(staffId);
                onStaffChange?.(staffOptions.find((person) => person.id === staffId));
              }}
            >
              <SelectTrigger
                id={`${id}-nhan-su`}
                ref={field.ref}
                className="w-full"
                aria-invalid={errors.staffId ? true : undefined}
                aria-describedby={errors.staffId ? `${id}-loi-nhan-su` : undefined}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value={NO_STAFF}>Không gắn nhân sự</SelectItem>
                {staffOptions.map((person) => (
                  <SelectItem key={person.id} value={String(person.id)}>
                    {person.code} - {person.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.staffId ? (
              <FieldError id={`${id}-loi-nhan-su`}>{errors.staffId.message}</FieldError>
            ) : null}
          </Field>
        )}
      />
      <TextField
        label="Họ tên"
        autoComplete="off"
        error={errors.name?.message}
        registration={form.register("name")}
      />
      <TextField
        label="Email đăng nhập"
        type="email"
        autoComplete="off"
        error={errors.email?.message}
        registration={form.register("email")}
      />
      <Controller
        control={form.control}
        name="role"
        render={({ field }) => (
          <Field data-invalid={errors.role ? true : undefined}>
            <FieldLabel htmlFor={`${id}-vai-tro`}>Vai trò</FieldLabel>
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger id={`${id}-vai-tro`} ref={field.ref} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {Object.entries(USER_ROLE_LABELS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.role ? <FieldError>{errors.role.message}</FieldError> : null}
          </Field>
        )}
      />
    </>
  );
}
