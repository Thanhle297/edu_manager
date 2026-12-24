import { describe, expect, it } from "vitest";
import { compareVietnameseNames } from "./names";

describe("compareVietnameseNames", () => {
  it("xếp theo tên trước, rồi đến họ và tên đệm, đúng thứ tự chữ cái tiếng Việt", () => {
    const sorted = [
      "Trần Văn Đức",
      "Phạm Thị Dung",
      "Lê Văn Ân",
      "Trần Thị An",
      "Nguyễn Văn Bình",
      "Lê Thị An",
      "Vũ Thị Ánh",
    ].sort(compareVietnameseNames);
    expect(sorted).toEqual([
      "Lê Thị An",
      "Trần Thị An",
      "Vũ Thị Ánh",
      "Lê Văn Ân",
      "Nguyễn Văn Bình",
      "Phạm Thị Dung",
      "Trần Văn Đức",
    ]);
  });

  it("bỏ qua khoảng trắng thừa", () => {
    expect(compareVietnameseNames(" Lê  Thị An ", "Lê Thị An")).toBe(0);
  });
});
