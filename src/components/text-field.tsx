import { useId } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";

import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type TextFieldProps = Omit<React.ComponentProps<"input">, "id"> & {
  label: string;
  error?: string;
  description?: string;
  registration: UseFormRegisterReturn;
};

/** Ô nhập kèm nhãn; lỗi được gắn với ô để trình đọc màn hình đọc cùng nhau. */
export function TextField({
  label,
  error,
  description,
  registration,
  className,
  ...props
}: TextFieldProps) {
  const id = useId();
  const describedBy = [description ? `${id}-mo-ta` : null, error ? `${id}-loi` : null]
    .filter(Boolean)
    .join(" ");
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={cn("h-11 md:h-9", className)}
        {...registration}
        {...props}
      />
      {description ? <FieldDescription id={`${id}-mo-ta`}>{description}</FieldDescription> : null}
      {error ? <FieldError id={`${id}-loi`}>{error}</FieldError> : null}
    </Field>
  );
}
