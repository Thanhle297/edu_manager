/** Đổi lỗi của Better Auth (một phần trả bằng tiếng Anh) thành thông báo tiếng Việt. */
export function authErrorMessage(error: {
  status?: number;
  code?: string;
  message?: string;
}): string {
  if (error.status === 429) {
    return "Bạn đã thử quá nhiều lần. Vui lòng đợi khoảng một phút rồi thử lại.";
  }
  switch (error.code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "Email hoặc mật khẩu không đúng.";
    case "INVALID_EMAIL":
      return "Email không hợp lệ.";
    case "INVALID_PASSWORD":
      return "Mật khẩu hiện tại không đúng.";
    case "PASSWORD_TOO_SHORT":
      return "Mật khẩu quá ngắn.";
    case "PASSWORD_TOO_LONG":
      return "Mật khẩu quá dài.";
  }
  // Tài khoản bị khóa hoặc nhân sự ngừng hoạt động: máy chủ đã trả tiếng Việt.
  if (error.status === 403 && error.message && /[^\u0000-\u007f]/.test(error.message)) {
    return error.message;
  }
  if (error.status === 401) return "Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.";
  return "Không thực hiện được. Vui lòng thử lại.";
}
