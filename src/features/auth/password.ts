// Bỏ các ký tự dễ đọc nhầm (0/O, 1/l/I) vì BGH đọc hoặc chép tay mật khẩu tạm cho giáo viên.
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Mật khẩu tạm ngẫu nhiên, sinh bằng `crypto`. */
export function randomPassword(length = 12): string {
  // Loại các giá trị ở phần dư để mọi ký tự có xác suất như nhau.
  const limit = 256 - (256 % ALPHABET.length);
  let result = "";
  while (result.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      if (byte < limit && result.length < length) result += ALPHABET[byte % ALPHABET.length];
    }
  }
  return result;
}
