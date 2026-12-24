/**
 * Bỏ dấu tiếng Việt và chuyển về chữ thường để so khớp khi tìm kiếm.
 * Chữ "đ/Đ" không tách được bằng NFD nên phải thay riêng.
 */
export function removeDiacritics(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}

export function normalizeForSearch(value: string): string {
  return removeDiacritics(value).toLowerCase().replace(/\s+/g, " ").trim();
}

/** `true` khi `haystack` chứa `query`, không phân biệt hoa thường và dấu. */
export function matchesSearch(haystack: string, query: string): boolean {
  return normalizeForSearch(haystack).includes(normalizeForSearch(query));
}
