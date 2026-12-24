"use client";

import { Loader2Icon, LogOutIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { authClient } from "@/features/auth/client";
import { cn } from "@/lib/utils";

export function SignOutButton({
  className,
  compact = false,
}: {
  className?: string;
  /** Màn hình hẹp chỉ hiện biểu tượng. */
  compact?: boolean;
}) {
  const [pending, setPending] = useState(false);

  async function signOut() {
    setPending(true);
    try {
      const { error } = await authClient.signOut();
      if (!error) {
        // Cố ý tải lại cả trang để bỏ mọi dữ liệu của phiên cũ còn trong bộ nhớ.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/dang-nhap");
        return;
      }
    } catch {
      // Báo lỗi chung ở dưới.
    }
    setPending(false);
    toast.error("Chưa đăng xuất được. Vui lòng thử lại.");
  }

  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={signOut}
      className={cn("h-11 min-w-11 lg:h-9", className)}
    >
      {pending ? (
        <Loader2Icon aria-hidden className="animate-spin" />
      ) : (
        <LogOutIcon aria-hidden />
      )}
      <span className={compact ? "sr-only sm:not-sr-only" : undefined}>Đăng xuất</span>
    </Button>
  );
}
