import { describe, expect, it } from "vitest";
import { matchesSearch, normalizeForSearch, removeDiacritics } from "@/lib/text";

describe("removeDiacritics", () => {
  it("bỏ dấu và giữ nguyên hoa thường", () => {
    expect(removeDiacritics("Trần Thị Bích Ngọc")).toBe("Tran Thi Bich Ngoc");
  });

  it("xử lý chữ đ và Đ", () => {
    expect(removeDiacritics("Đỗ đình Đức")).toBe("Do dinh Duc");
  });

  it("xử lý chuỗi đã ở dạng tổ hợp (NFD)", () => {
    expect(removeDiacritics("Tiếng Việt".normalize("NFD"))).toBe("Tieng Viet");
  });
});

describe("normalizeForSearch", () => {
  it("chuyển chữ thường và gộp khoảng trắng", () => {
    expect(normalizeForSearch("  Lê   Văn  ĐẠT ")).toBe("le van dat");
  });
});

describe("matchesSearch", () => {
  it("tìm được khi gõ không dấu hoặc có dấu", () => {
    expect(matchesSearch("Nguyễn Văn Đức", "van duc")).toBe(true);
    expect(matchesSearch("Nguyen Van Duc", "Đức")).toBe(true);
  });

  it("từ khóa rỗng khớp mọi giá trị", () => {
    expect(matchesSearch("Toán", "   ")).toBe(true);
  });

  it("trả false khi không khớp", () => {
    expect(matchesSearch("Ngữ văn", "toan")).toBe(false);
  });
});
