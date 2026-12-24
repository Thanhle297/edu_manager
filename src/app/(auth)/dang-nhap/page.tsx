import type { Metadata } from "next";
import { connection } from "next/server";

import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { LoginForm } from "@/features/auth/components/login-form";
import { safeInternalPath } from "@/lib/safe-path";

export const metadata: Metadata = { title: "Đăng nhập" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ tiep?: string | string[] }>;
}) {
  // Tên trường đọc lúc chạy, không đóng cứng vào bản build.
  await connection();
  const { tiep } = await searchParams;
  const schoolName = process.env.SCHOOL_NAME?.trim() || "Trường THCS";

  return (
    <main className="flex flex-1 items-center justify-center bg-secondary p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <h1 className="text-xl font-semibold text-primary">{schoolName}</h1>
          <CardDescription>Đăng nhập để xem phân công giảng dạy và bán trú.</CardDescription>
        </CardHeader>
        <CardContent>
          <LoginForm next={safeInternalPath(tiep) ?? "/"} />
          <p className="mt-4 text-sm text-muted-foreground">
            Quên mật khẩu? Liên hệ Ban giám hiệu để được đặt lại.
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
