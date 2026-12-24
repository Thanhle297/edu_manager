"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2Icon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { FieldError, FieldGroup } from "@/components/ui/field";

import { authClient } from "../client";
import { authErrorMessage } from "../messages";
import { changePasswordSchema } from "../schemas";
import { TextField } from "@/components/text-field";
import { useHydrated } from "@/components/use-hydrated";

const EMPTY = { currentPassword: "", newPassword: "", confirmPassword: "" };

export function ChangePasswordForm({ minLength }: { minLength: number }) {
  const hydrated = useHydrated();
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const form = useForm({
    resolver: zodResolver(changePasswordSchema(minLength)),
    defaultValues: EMPTY,
  });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async ({ currentPassword, newPassword }) => {
    setFailure(null);
    setDone(false);
    try {
      const { error } = await authClient.changePassword({
        currentPassword,
        newPassword,
        // Đăng xuất mọi thiết bị khác đang dùng mật khẩu cũ.
        revokeOtherSessions: true,
      });
      if (error) {
        const message = authErrorMessage(error);
        if (error.code === "INVALID_PASSWORD") {
          form.setError("currentPassword", { message }, { shouldFocus: true });
        } else {
          setFailure(message);
        }
        return;
      }
      form.reset(EMPTY);
      setDone(true);
      toast.success("Đã đổi mật khẩu.");
    } catch {
      setFailure("Không kết nối được tới máy chủ. Vui lòng thử lại.");
    }
  });

  return (
    <form method="post" noValidate onSubmit={submit}>
      <fieldset disabled={!hydrated || isSubmitting}>
        <FieldGroup>
          <TextField
            label="Mật khẩu hiện tại"
            type="password"
            autoComplete="current-password"
            error={errors.currentPassword?.message}
            registration={form.register("currentPassword")}
          />
          <TextField
            label="Mật khẩu mới"
            type="password"
            autoComplete="new-password"
            description={`Ít nhất ${minLength} ký tự.`}
            error={errors.newPassword?.message}
            registration={form.register("newPassword")}
          />
          <TextField
            label="Nhập lại mật khẩu mới"
            type="password"
            autoComplete="new-password"
            error={errors.confirmPassword?.message}
            registration={form.register("confirmPassword")}
          />
          {failure ? <FieldError>{failure}</FieldError> : null}
          {done ? (
            <p role="status" className="text-sm text-primary">
              Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.
            </p>
          ) : null}
          <Button type="submit" className="h-11 md:h-9">
            {isSubmitting ? <Loader2Icon aria-hidden className="animate-spin" /> : null}
            {isSubmitting ? "Đang lưu..." : "Đổi mật khẩu"}
          </Button>
        </FieldGroup>
      </fieldset>
    </form>
  );
}
