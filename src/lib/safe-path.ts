/**
 * Lọc đường dẫn quay lại sau đăng nhập (tham số `tiep`). Chỉ nhận đường dẫn nội bộ bắt đầu bằng đúng
 * một dấu `/`, để liên kết lạ không đưa người dùng ra trang web khác.
 */
export function safeInternalPath(value: string | string[] | null | undefined): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return null;
  // Trình duyệt coi `\` như `/` và bỏ qua tab, xuống dòng, nên `/\x` hay `/<tab>/x` đều ra ngoài được.
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return null;
  // Không quay lại chính trang đăng nhập.
  if (/^\/dang-nhap(?:[/?#]|$)/.test(value)) return null;
  return value;
}
