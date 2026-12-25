import { describe, expect, it } from "vitest";
import { assignmentsOverlap, isAssignmentActive } from "./assignments";
import { addDays, eachDate } from "./dates";

const dates = (fromDate: string | null, toDate: string | null) => ({ fromDate, toDate });

describe("isAssignmentActive", () => {
  it("tính cả hai đầu", () => {
    const item = dates("2027-03-01", "2027-03-31");
    expect(isAssignmentActive(item, "2027-02-28")).toBe(false);
    expect(isAssignmentActive(item, "2027-03-01")).toBe(true);
    expect(isAssignmentActive(item, "2027-03-31")).toBe(true);
    expect(isAssignmentActive(item, "2027-04-01")).toBe(false);
  });

  it("null là không giới hạn đầu đó", () => {
    expect(isAssignmentActive(dates(null, null), "2000-01-01")).toBe(true);
    expect(isAssignmentActive(dates(null, "2027-03-31"), "2000-01-01")).toBe(true);
    expect(isAssignmentActive(dates(null, "2027-03-31"), "2027-04-01")).toBe(false);
    expect(isAssignmentActive(dates("2027-03-01", null), "2100-01-01")).toBe(true);
    expect(isAssignmentActive(dates("2027-03-01", null), "2027-02-28")).toBe(false);
  });
});

describe("assignmentsOverlap", () => {
  it("nối tiếp nhau thì không chồng, chung một ngày thì chồng", () => {
    expect(assignmentsOverlap(dates(null, "2027-02-28"), dates("2027-03-01", null))).toBe(false);
    expect(assignmentsOverlap(dates(null, "2027-03-01"), dates("2027-03-01", null))).toBe(true);
    expect(assignmentsOverlap(dates(null, null), dates("2027-03-01", "2027-03-01"))).toBe(true);
    expect(assignmentsOverlap(dates(null, null), dates(null, null))).toBe(true);
  });

  it("đúng nghĩa là có ít nhất một ngày cả hai cùng hiệu lực, không phụ thuộc thứ tự", () => {
    const start = "2027-03-01";
    const days = [null, 1, 2, 3, 4].map((day) => (day === null ? null : addDays(start, day)));
    const all = days.flatMap((from) => days.map((to) => dates(from, to)));
    const valid = all.filter((item) => !item.fromDate || !item.toDate || item.fromDate <= item.toDate);
    // Rộng hơn mọi mốc ở trên, đủ để đại diện cho phần không giới hạn.
    const range = eachDate(start, addDays(start, 5));
    for (const a of valid) {
      for (const b of valid) {
        const shared = range.some((day) => isAssignmentActive(a, day) && isAssignmentActive(b, day));
        expect(assignmentsOverlap(a, b), JSON.stringify([a, b])).toBe(shared);
      }
    }
  });
});
