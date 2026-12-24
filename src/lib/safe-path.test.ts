import { describe, expect, it } from "vitest";
import { safeInternalPath } from "./safe-path";

describe("safeInternalPath", () => {
  it("giữ đường dẫn nội bộ", () => {
    expect(safeInternalPath("/tai-khoan")).toBe("/tai-khoan");
    expect(safeInternalPath("/day-thay?from=2027-01-11#a")).toBe("/day-thay?from=2027-01-11#a");
  });

  it.each([
    "//evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "https://evil.example",
    "javascript:alert(1)",
    "tai-khoan",
    "",
    "/dang-nhap",
    "/dang-nhap?tiep=/x",
  ])("bỏ %j", (value) => {
    expect(safeInternalPath(value)).toBeNull();
  });

  it("bỏ giá trị không phải một chuỗi", () => {
    expect(safeInternalPath(undefined)).toBeNull();
    expect(safeInternalPath(null)).toBeNull();
    expect(safeInternalPath(["/a", "/b"])).toBeNull();
  });
});
