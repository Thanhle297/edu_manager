import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { SignOutButton } from "@/components/nav/sign-out-button";
import { Button } from "@/components/ui/button";
import { ForbiddenError, requireStaff, UnauthenticatedError } from "@/server/authz";

export const metadata: Metadata = { title: "Bạn không có quyền" };

/** Lý do cụ thể (bị khóa, nhân sự đã nghỉ...) nếu tài khoản không còn dùng được. */
async function reason(): Promise<string> {
  try {
    await requireStaff();
  } catch (error) {
    if (error instanceof UnauthenticatedError) redirect("/dang-nhap");
    if (error instanceof ForbiddenError) return error.message;
    throw error;
  }
  return "Tài khoản của bạn không được phép xem trang này.";
}

export default async function ForbiddenPage() {
  await connection();
  const message = await reason();
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-4 text-center">
      <h1 className="text-xl font-semibold text-primary">Bạn không có quyền</h1>
      <p className="max-w-md text-sm text-muted-foreground">{message}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button asChild className="h-11 md:h-9">
          <Link href="/">Về trang chính</Link>
        </Button>
        <SignOutButton />
      </div>
    </main>
  );
}
