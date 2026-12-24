import { describe, expect, it } from "vitest";
import { pickSemester, type SelectedSemester } from "./semester-shared";

const semester = (id: number, startDate: string, isCurrent = false): SelectedSemester => ({
  id,
  schoolYearId: 1,
  number: id,
  name: `HK${id}`,
  startDate,
  endDate: startDate,
  weeks: 18,
  standardPeriods: 20,
  isCurrent,
});

const list = [semester(1, "2026-09-05", true), semester(2, "2027-01-11")];

describe("pickSemester", () => {
  it("theo cookie hợp lệ", () => {
    expect(pickSemester(list, "2")?.id).toBe(2);
  });

  it.each([undefined, "", "99", "abc", "2.0"])("cookie %j thì về học kỳ hiện tại", (value) => {
    expect(pickSemester(list, value)?.id).toBe(1);
  });

  it("không có học kỳ hiện tại thì lấy học kỳ muộn nhất", () => {
    expect(pickSemester([semester(1, "2026-09-05"), semester(2, "2027-01-11")], "x")?.id).toBe(2);
  });

  it("chưa có học kỳ nào", () => {
    expect(pickSemester([], "1")).toBeNull();
  });
});
