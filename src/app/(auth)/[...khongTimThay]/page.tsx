import { notFound } from "next/navigation";

/** Bắt mọi đường dẫn chưa có trang để hiện `not-found.tsx` tiếng Việt. Route cụ thể luôn được ưu tiên. */
export default function UnknownPage() {
  notFound();
}
