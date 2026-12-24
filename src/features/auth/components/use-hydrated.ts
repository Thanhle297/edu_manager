import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** `false` cho tới khi trang chạy được JavaScript, để biểu mẫu mật khẩu không bị gửi kiểu thuần HTML. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
