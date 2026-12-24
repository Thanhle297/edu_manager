"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2Icon } from "lucide-react";
import { useState } from "react";
import { useForm, type FieldValues, type Path, type UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldError, FieldGroup } from "@/components/ui/field";
import type { ActionResult } from "@/lib/action";

import { createAccount, resetPassword, updateAccount } from "../actions";
import { randomPassword } from "../password";
import type { AccountRow, StaffOption } from "../queries";
import {
  accountSchema,
  createAccountSchema,
  passwordSchema,
  type AccountValues,
} from "../schemas";
import { AccountFields } from "./account-fields";
import { TextField } from "@/components/text-field";

/** Mật khẩu vừa đặt, chỉ giữ trong bộ nhớ trình duyệt để hiện một lần. */
export type IssuedPassword = { title: string; email: string; password: string };

/** Gắn lỗi máy chủ trả về vào đúng ô; trả về thông báo chung nếu không thuộc ô nào. */
function applyFailure<T extends FieldValues>(
  form: UseFormReturn<T>,
  result: Extract<ActionResult, { ok: false }>,
): string | null {
  const known = Object.entries(result.fieldErrors ?? {}).filter(([name]) => name in form.getValues());
  for (const [name, message] of known) form.setError(name as Path<T>, { message });
  return known.length > 0 ? null : result.message;
}

const CONNECTION_ERROR = "Không kết nối được tới máy chủ. Vui lòng thử lại.";

function SubmitButton({ pending, label }: { pending: boolean; label: string }) {
  return (
    <Button type="submit" disabled={pending}>
      {pending ? <Loader2Icon aria-hidden className="animate-spin" /> : null}
      {pending ? "Đang lưu..." : label}
    </Button>
  );
}

/** Ô mật khẩu tạm kèm nút sinh ngẫu nhiên. */
function TemporaryPassword<T extends FieldValues & { password: string }>({
  form,
  error,
}: {
  form: UseFormReturn<T>;
  error?: string;
}) {
  const [visible, setVisible] = useState(false);
  const name = "password" as Path<T>;
  return (
    <div className="flex flex-col gap-2">
      <TextField
        label="Mật khẩu tạm"
        type={visible ? "text" : "password"}
        autoComplete="new-password"
        error={error}
        registration={form.register(name)}
      />
      <Button
        type="button"
        variant="outline"
        className="self-start"
        onClick={() => {
          form.setValue(name, randomPassword() as T[Path<T>], { shouldValidate: true });
          setVisible(true);
        }}
      >
        Tạo ngẫu nhiên
      </Button>
    </div>
  );
}

export function CreateAccountDialog({
  staffOptions,
  minLength,
  onClose,
  onIssued,
}: {
  staffOptions: StaffOption[];
  minLength: number;
  onClose: () => void;
  onIssued: (issued: IssuedPassword) => void;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm({
    resolver: zodResolver(createAccountSchema(minLength)),
    defaultValues: {
      staffId: null as number | null,
      name: "",
      email: "",
      role: "teacher" as AccountValues["role"],
      password: "",
    },
  });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      const result = await createAccount(values);
      if (!result.ok) {
        setFailure(applyFailure(form, result));
        return;
      }
      toast.success("Đã tạo tài khoản.");
      onIssued({ title: "Đã tạo tài khoản", email: values.email, password: values.password });
    } catch {
      setFailure(CONNECTION_ERROR);
    }
  });

  return (
    <Dialog open onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Tạo tài khoản</DialogTitle>
          <DialogDescription>Chọn nhân sự để điền sẵn họ tên và email.</DialogDescription>
        </DialogHeader>
        <form method="post" noValidate onSubmit={submit}>
          <FieldGroup>
            <AccountFields
              form={form as unknown as UseFormReturn<AccountValues>}
              staffOptions={staffOptions}
              onStaffChange={(person) => {
                if (!person) return;
                form.setValue("name", person.fullName, { shouldValidate: form.formState.isSubmitted });
                form.setValue("email", person.email ?? "", {
                  shouldValidate: form.formState.isSubmitted,
                });
              }}
            />
            <TemporaryPassword form={form} error={errors.password?.message} />
            {failure ? <FieldError>{failure}</FieldError> : null}
            <DialogFooter>
              <SubmitButton pending={isSubmitting} label="Tạo tài khoản" />
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function EditAccountDialog({
  account,
  staffOptions,
  onClose,
}: {
  account: AccountRow;
  staffOptions: StaffOption[];
  onClose: () => void;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm<AccountValues>({
    resolver: zodResolver(accountSchema),
    defaultValues: {
      staffId: account.staffId,
      name: account.name,
      email: account.email,
      role: account.role,
    },
  });
  const { isSubmitting } = form.formState;
  // Nhân sự đang gắn luôn có trong danh sách, kể cả khi đã ngừng hoạt động.
  const options =
    account.staffId === null
      ? staffOptions
      : [
          {
            id: account.staffId,
            code: account.staffCode ?? "",
            fullName: account.staffName ?? "",
            email: null,
          },
          ...staffOptions,
        ];

  const submit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      const result = await updateAccount({ userId: account.id, ...values });
      if (!result.ok) {
        setFailure(applyFailure(form, result));
        return;
      }
      toast.success("Đã lưu thay đổi.");
      onClose();
    } catch {
      setFailure(CONNECTION_ERROR);
    }
  });

  return (
    <Dialog open onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Sửa tài khoản</DialogTitle>
        </DialogHeader>
        <form method="post" noValidate onSubmit={submit}>
          <FieldGroup>
            <AccountFields form={form} staffOptions={options} />
            {failure ? <FieldError>{failure}</FieldError> : null}
            <DialogFooter>
              <SubmitButton pending={isSubmitting} label="Lưu" />
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ResetPasswordDialog({
  account,
  minLength,
  onClose,
  onIssued,
}: {
  account: AccountRow;
  minLength: number;
  onClose: () => void;
  onIssued: (issued: IssuedPassword) => void;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm({
    resolver: zodResolver(z.object({ password: passwordSchema(minLength) })),
    defaultValues: { password: "" },
  });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async ({ password }) => {
    setFailure(null);
    try {
      const result = await resetPassword({ userId: account.id, password });
      if (!result.ok) {
        setFailure(applyFailure(form, result));
        return;
      }
      toast.success("Đã đặt lại mật khẩu.");
      onIssued({ title: "Đã đặt lại mật khẩu", email: account.email, password });
    } catch {
      setFailure(CONNECTION_ERROR);
    }
  });

  return (
    <Dialog open onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Đặt lại mật khẩu</DialogTitle>
          <DialogDescription>
            Tài khoản {account.email} sẽ bị đăng xuất khỏi mọi thiết bị.
          </DialogDescription>
        </DialogHeader>
        <form method="post" noValidate onSubmit={submit}>
          <FieldGroup>
            <TemporaryPassword form={form} error={errors.password?.message} />
            {failure ? <FieldError>{failure}</FieldError> : null}
            <DialogFooter>
              <SubmitButton pending={isSubmitting} label="Đặt lại mật khẩu" />
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function IssuedPasswordDialog({
  issued,
  onClose,
}: {
  issued: IssuedPassword;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{issued.title}</DialogTitle>
          <DialogDescription>
            Ghi lại mật khẩu tạm của {issued.email} ngay. Đóng hộp này là không xem lại được.
          </DialogDescription>
        </DialogHeader>
        <p
          data-testid="mat-khau-tam"
          className="rounded-lg bg-muted p-3 text-center font-mono text-base break-all select-all"
        >
          {issued.password}
        </p>
        <DialogFooter>
          <Button onClick={onClose}>Đã ghi lại</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
