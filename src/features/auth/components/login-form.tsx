"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2Icon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { FieldError, FieldGroup } from "@/components/ui/field";

import { authClient } from "../client";
import { authErrorMessage } from "../messages";
import { TextField } from "@/components/text-field";
import { useHydrated } from "@/components/use-hydrated";

const schema = z.object({
  email: z.string().trim().pipe(z.email("Nhập email hợp lệ.")),
  password: z.string().min(1, "Chưa nhập mật khẩu."),
});

/** `next` đã được lọc bằng `safeInternalPath()` ở máy chủ. */
export function LoginForm({ next }: { next: string }) {
  const hydrated = useHydrated();
  const [failure, setFailure] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { email: "", password: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const busy = isSubmitting || leaving;

  const submit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      const { error } = await authClient.signIn.email(values);
      if (error) {
        setFailure(authErrorMessage(error));
        return;
      }
      setLeaving(true);
      // Tải lại cả trang để mọi layout đọc phiên mới.
      window.location.assign(next);
    } catch {
      setFailure("Không kết nối được tới máy chủ. Vui lòng thử lại.");
    }
  });

  return (
    <form method="post" noValidate onSubmit={submit}>
      <fieldset disabled={!hydrated || busy}>
        <FieldGroup>
          <TextField
            label="Email"
            type="email"
            autoComplete="username"
            autoFocus
            error={errors.email?.message}
            registration={form.register("email")}
          />
          <TextField
            label="Mật khẩu"
            type="password"
            autoComplete="current-password"
            error={errors.password?.message}
            registration={form.register("password")}
          />
          {failure ? <FieldError>{failure}</FieldError> : null}
          <Button type="submit" className="h-11 md:h-9">
            {busy ? <Loader2Icon aria-hidden className="animate-spin" /> : null}
            {busy ? "Đang đăng nhập..." : "Đăng nhập"}
          </Button>
        </FieldGroup>
      </fieldset>
    </form>
  );
}
