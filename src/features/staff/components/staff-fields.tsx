"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm, type UseFormReturn } from "react-hook-form";
import type { z } from "zod";

import { FieldError, FieldLegend, FieldSet } from "@/components/ui/field";
import { TextField } from "@/features/auth/components/text-field";
import { CheckboxField, SelectField } from "@/features/catalog/components/form-kit";

import type { StaffDetail, StaffFormOptions } from "../queries";
import { STAFF_KIND_LABELS, staffSchema } from "../schemas";

export function useStaffForm(person: StaffDetail["person"] | null) {
  return useForm({
    resolver: zodResolver(staffSchema),
    defaultValues: {
      id: person?.id ?? null,
      code: person?.code ?? "",
      fullName: person?.fullName ?? "",
      kind: person?.kind ?? ("teacher" as const),
      departmentId: person?.departmentId ?? null,
      email: person?.email ?? "",
      phone: person?.phone ?? "",
      subjectIds: person?.subjectIds ?? [],
    },
  });
}

type StaffForm = UseFormReturn<z.input<typeof staffSchema>, unknown, z.output<typeof staffSchema>>;

export function StaffFields({ form, options }: { form: StaffForm; options: StaffFormOptions }) {
  const { errors } = form.formState;
  return (
    <>
      <TextField
        label="Mã nhân sự"
        autoComplete="off"
        error={errors.code?.message}
        registration={form.register("code")}
      />
      <TextField
        label="Họ tên"
        autoComplete="off"
        error={errors.fullName?.message}
        registration={form.register("fullName")}
      />
      <SelectField
        control={form.control}
        name="kind"
        label="Loại"
        options={Object.entries(STAFF_KIND_LABELS).map(([value, label]) => ({ value, label }))}
      />
      <SelectField
        control={form.control}
        name="departmentId"
        label="Tổ chuyên môn"
        numeric
        noneLabel="Không thuộc tổ"
        options={options.departments.map((item) => ({ value: item.id, label: item.name }))}
      />
      <TextField
        label="Email"
        type="email"
        autoComplete="off"
        error={errors.email?.message}
        registration={form.register("email")}
      />
      <TextField
        label="Điện thoại"
        type="tel"
        autoComplete="off"
        error={errors.phone?.message}
        registration={form.register("phone")}
      />
      <Controller
        control={form.control}
        name="subjectIds"
        render={({ field }) => (
          <FieldSet>
            <FieldLegend variant="label">Môn dạy</FieldLegend>
            <div className="grid gap-2 sm:grid-cols-2">
              {options.subjects.map((subject) => (
                <CheckboxField
                  key={subject.id}
                  label={subject.name}
                  checked={field.value.includes(subject.id)}
                  onChange={(checked) =>
                    field.onChange(
                      checked
                        ? [...field.value, subject.id]
                        : field.value.filter((item) => item !== subject.id),
                    )
                  }
                />
              ))}
            </div>
            {errors.subjectIds ? <FieldError>{errors.subjectIds.message}</FieldError> : null}
          </FieldSet>
        )}
      />
    </>
  );
}
