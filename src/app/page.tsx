import { redirect } from "next/navigation";
import { connection } from "next/server";

import { requireStaffPage } from "@/lib/page-guard";
import { ForbiddenError, requireAdmin, UnauthenticatedError } from "@/server/authz";

/** Trang gốc chỉ chuyển người dùng tới trang chính theo vai trò. */
export default async function HomePage() {
  await connection();
  let isAdmin = false;
  try {
    await requireAdmin();
    isAdmin = true;
  } catch (error) {
    if (error instanceof UnauthenticatedError) redirect("/dang-nhap");
    if (!(error instanceof ForbiddenError)) throw error;
  }
  if (isAdmin) redirect("/tong-quan");
  await requireStaffPage();
  redirect("/lich-cua-toi");
}
