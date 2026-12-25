import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Chỉ xem có cookie phiên hay không để đưa người chưa đăng nhập về `/dang-nhap`. Đây KHÔNG phải kiểm
 * tra quyền: cookie giả vẫn đi qua được, quyền thật kiểm tra ở layout, page, `queries.ts` và
 * `actions.ts`.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (pathname === "/dang-nhap" || getSessionCookie(request)) return NextResponse.next();

  const url = request.nextUrl.clone();
  url.pathname = "/dang-nhap";
  url.search = "";
  // Trang đăng nhập lọc lại giá trị này bằng `safeInternalPath()`.
  if (pathname !== "/") url.searchParams.set("tiep", `${pathname}${search}`);
  return NextResponse.redirect(url);
}

export const config = {
  // Bỏ qua API đăng nhập, file của Next và file tĩnh. Route xuất Excel tự trả 401: nếu chuyển hướng thì
  // hết phiên mà bấm nút xuất, trình duyệt sẽ lưu trang đăng nhập thành file.
  matcher: [
    "/((?!api/auth/|api/export/|_next/|favicon\\.ico|.*\\.(?:png|jpe?g|gif|svg|webp|ico|txt|xml|webmanifest)$).*)",
  ],
};
