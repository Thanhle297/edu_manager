import { useEffect, useRef } from "react";

/**
 * Hộp thoại mở bằng state (không có `DialogTrigger`) làm mất tiêu điểm khi đóng. Gọi hàm trả về với
 * phần tử mở hộp; khi `open` trở lại `false` thì tiêu điểm về phần tử đó.
 */
export function useReturnFocus(open: boolean) {
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    // Chạy sau phần xử lý tiêu điểm của chính hộp thoại.
    setTimeout(() => opener.current?.focus(), 0);
  }, [open]);

  return (element: HTMLElement) => {
    opener.current = element;
  };
}
