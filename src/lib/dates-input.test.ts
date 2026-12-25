import { expect, it } from "vitest";
import { inSupportedYears, isSupportedDate, isSupportedMonth } from "./dates-input";

it("chỉ nhận năm 2000-2100, tính cả hai đầu", () => {
  expect(["2000-01-01", "2100-12-31", "2100-12"].map(inSupportedYears)).toEqual([true, true, true]);
  expect(["1999-12-31", "2101-01-01", "", "abcd"].map(inSupportedYears)).toEqual([
    false,
    false,
    false,
    false,
  ]);
});

it("isSupportedDate từ chối ngày không có thật, ngoài khoảng hoặc không phải chuỗi", () => {
  expect(["2000-01-01", "2100-12-31", "2028-02-29"].every(isSupportedDate)).toBe(true);
  for (const value of ["1999-12-31", "2101-01-01", "2027-02-30", "2027-01", "", undefined, ["2027-01-01"]]) {
    expect(isSupportedDate(value)).toBe(false);
  }
});

it("isSupportedMonth từ chối tháng sai, ngoài khoảng hoặc không phải chuỗi", () => {
  expect(["2000-01", "2100-12"].every(isSupportedMonth)).toBe(true);
  for (const value of ["1999-12", "2101-01", "2027-13", "2027-01-01", undefined, ["2027-01"]]) {
    expect(isSupportedMonth(value)).toBe(false);
  }
});
