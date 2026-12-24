/**
 * Gọi Better Auth qua HTTP từ trình duyệt. Đăng nhập phải đi đường này vì giới hạn số lần thử chỉ áp
 * dụng ở đó.
 *
 * Cố ý không dùng `better-auth/react`: gói đó kéo cả phần đọc biến môi trường của máy chủ (tên
 * `BETTER_AUTH_SECRET`...) vào mã gửi xuống trình duyệt, trong khi web chỉ cần ba endpoint.
 */
export interface AuthError {
  status: number;
  code?: string;
  message?: string;
}

/** Ném lỗi khi không tới được máy chủ; máy chủ từ chối thì trả `error`. */
async function post(path: string, body: unknown): Promise<{ error: AuthError | null }> {
  const response = await fetch(`/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.ok) return { error: null };
  const detail = (await response.json().catch(() => null)) as Partial<AuthError> | null;
  return {
    error: { status: response.status, code: detail?.code, message: detail?.message },
  };
}

export const authClient = {
  signIn: {
    email: (body: { email: string; password: string }) => post("/sign-in/email", body),
  },
  changePassword: (body: {
    currentPassword: string;
    newPassword: string;
    revokeOtherSessions: boolean;
  }) => post("/change-password", body),
  signOut: () => post("/sign-out", {}),
};
