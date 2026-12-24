"use client";

/** Phần dùng chung của các biểu mẫu danh mục và nhân sự. */
import { Loader2Icon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  Controller,
  type Control,
  type FieldValues,
  type Path,
  type UseFormReturn,
} from "react-hook-form";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import type { ActionResult } from "@/lib/action";

const CONNECTION_ERROR = "Không kết nối được tới máy chủ. Vui lòng thử lại.";

/** Gọi Server Action từ nút bấm; lỗi hiện bằng thông báo nổi. Trả `true` khi thành công. */
export async function runWithToast(
  action: () => Promise<ActionResult<unknown>>,
  success: string,
): Promise<boolean> {
  try {
    const result = await action();
    if (!result.ok) {
      toast.error(result.message);
      return false;
    }
    toast.success(success);
    return true;
  } catch {
    toast.error(CONNECTION_ERROR);
    return false;
  }
}

/**
 * Đóng hộp thoại thì đưa tiêu điểm về nút đã mở nó. Các hộp thoại ở đây mở bằng state, không có
 * `DialogTrigger`, nên Radix không tự làm được.
 */
export function ReturnFocus({
  children,
  opener: givenOpener,
}: {
  children: React.ReactNode;
  /** Mặc định là phần tử đang có tiêu điểm lúc hộp thoại mở. */
  opener?: Element | null;
}) {
  const [opener] = useState(
    () => givenOpener ?? (typeof document === "undefined" ? null : document.activeElement),
  );
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Chờ hộp thoại gỡ xong; `mounted` chặn lần gỡ giả của Strict Mode.
      setTimeout(() => {
        if (!mounted.current && opener instanceof HTMLElement && opener.isConnected) opener.focus();
      }, 0);
    };
  }, [opener]);
  return children;
}

/** Biểu mẫu gửi Server Action: gắn lỗi máy chủ vào đúng ô, lỗi chung hiện trên nút gửi. */
export function ActionForm<I extends FieldValues, O>({
  form,
  action,
  success,
  submitLabel = "Lưu",
  onDone,
  footer: Footer = "div",
  children,
}: {
  form: UseFormReturn<I, unknown, O>;
  action: (values: O) => Promise<ActionResult<unknown>>;
  success: string;
  submitLabel?: string;
  onDone?: () => void;
  footer?: React.ElementType;
  children: React.ReactNode;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const [question, setQuestion] = useState<{ message: string; values: O } | null>(null);
  // Nút gửi bị khóa trong lúc lưu nên mất tiêu điểm; ghi lại trước khi gửi.
  const [submitter, setSubmitter] = useState<Element | null>(null);
  const { isSubmitting } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      const result = await action(values);
      if (!result.ok) {
        if (result.fieldErrors?.confirm) {
          setQuestion({ message: result.fieldErrors.confirm, values });
          return;
        }
        const known = Object.entries(result.fieldErrors ?? {}).filter(
          ([name]) => name in (form.getValues() as object),
        );
        for (const [name, message] of known) form.setError(name as Path<I>, { message });
        if (known.length === 0) setFailure(result.message);
        return;
      }
      toast.success(success);
      onDone?.();
    } catch {
      setFailure(CONNECTION_ERROR);
    }
  });

  return (
    <form
      method="post"
      noValidate
      onSubmit={(event) => {
        setSubmitter(document.activeElement);
        return submit(event);
      }}
    >
      <FieldGroup>
        {children}
        {failure ? <FieldError>{failure}</FieldError> : null}
        <Footer className={Footer === "div" ? "flex justify-end" : undefined}>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? <Loader2Icon aria-hidden className="animate-spin" /> : null}
            {isSubmitting ? "Đang lưu..." : submitLabel}
          </Button>
        </Footer>
      </FieldGroup>
      {question ? (
        <ReturnFocus opener={submitter}>
          <ConfirmDialog
            open
            onOpenChange={(open) => !open && setQuestion(null)}
            title="Xác nhận thay đổi"
            description={question.message}
            confirmLabel="Vẫn lưu"
            onConfirm={async () => {
              const result = await action({ ...question.values, confirmed: true });
              if (!result.ok) {
                setFailure(result.message);
                return true;
              }
              toast.success(success);
              onDone?.();
              return true;
            }}
          />
        </ReturnFocus>
      ) : null}
    </form>
  );
}

export function FormDialog<I extends FieldValues, O>({
  title,
  description,
  onClose,
  ...props
}: {
  title: string;
  description?: string;
  onClose: () => void;
  form: UseFormReturn<I, unknown, O>;
  action: (values: O) => Promise<ActionResult<unknown>>;
  success: string;
  submitLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <ReturnFocus>
      <Dialog
        open
        onOpenChange={(open) => !open && !props.form.formState.isSubmitting && onClose()}
      >
        <DialogContent
          className="max-h-[90dvh] overflow-y-auto"
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          <ActionForm {...props} footer={DialogFooter} onDone={onClose} />
        </DialogContent>
      </Dialog>
    </ReturnFocus>
  );
}

/** Hộp xác nhận xóa; bị từ chối thì giữ mở và hiện lý do ngay trong hộp. */
export function DeleteDialog({
  title,
  description,
  action,
  success,
  onClose,
  onDeleted,
}: {
  title: string;
  description: string;
  action: () => Promise<ActionResult<unknown>>;
  success: string;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const [reason, setReason] = useState<string | null>(null);
  return (
    <ReturnFocus>
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      description={
        <>
          {description}
          {reason ? (
            <span role="alert" className="mt-2 block font-medium text-destructive">
              {reason}
            </span>
          ) : null}
        </>
      }
      confirmLabel="Xóa"
      destructive
      onConfirm={async () => {
        setReason(null);
        const result = await action();
        if (!result.ok) {
          setReason(result.message);
          return false;
        }
        toast.success(success);
        onDeleted?.();
        return true;
      }}
    />
    </ReturnFocus>
  );
}

export function SelectField<I extends FieldValues>({
  control,
  name,
  label,
  options,
  placeholder,
  numeric = false,
  noneLabel,
}: {
  control: Control<I, unknown, never> | Control<I>;
  name: Path<I>;
  label: string;
  options: { value: string | number; label: string }[];
  placeholder?: string;
  /** Giá trị trong biểu mẫu là số. */
  numeric?: boolean;
  /** Có thì thêm lựa chọn bỏ trống (giá trị `null`). */
  noneLabel?: string;
}) {
  const id = useId();
  return (
    <Controller
      control={control as Control<I>}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.error ? true : undefined}>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <Select
            value={field.value == null ? (noneLabel ? "none" : "") : String(field.value)}
            onValueChange={(value) =>
              field.onChange(value === "none" ? null : numeric ? Number(value) : value)
            }
          >
            <SelectTrigger
              id={id}
              ref={field.ref}
              className="w-full"
              aria-invalid={fieldState.error ? true : undefined}
            >
              <SelectValue placeholder={placeholder} />
            </SelectTrigger>
            <SelectContent position="popper">
              {noneLabel ? <SelectItem value="none">{noneLabel}</SelectItem> : null}
              {options.map((option) => (
                <SelectItem key={option.value} value={String(option.value)}>
                  {option.label}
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

export function CheckboxField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <Field orientation="horizontal">
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
    </Field>
  );
}

/** Hai nút Sửa, Xóa ở cuối mỗi dòng. */
export function RowActions({
  name,
  onEdit,
  onDelete,
}: {
  name: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex justify-end gap-1">
      <Button variant="outline" size="sm" aria-label={`Sửa ${name}`} onClick={onEdit}>
        Sửa
      </Button>
      <Button variant="destructive" size="sm" aria-label={`Xóa ${name}`} onClick={onDelete}>
        Xóa
      </Button>
    </div>
  );
}
