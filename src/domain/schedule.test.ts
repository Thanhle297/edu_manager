import { expect, it } from "vitest";
import { hasEnded } from "./index";

// 11/01/2027 là thứ Hai.
const MONDAY = "2027-01-11";
const TUESDAY = "2027-01-12";

it("hasEnded: qua ngày, hoặc hôm nay mà đã hết giờ theo khung giờ", () => {
  const periodTimes = [
    { session: "S" as const, period: 1, startTime: "07:15", endTime: "08:00" },
    { session: "S" as const, period: 2, startTime: "08:05", endTime: "08:50" },
  ];
  const lesson = { date: MONDAY, session: "S" as const, period: 1 };
  const at = (date: string, time: string) => hasEnded(periodTimes, lesson, { date, time });
  expect(at(TUESDAY, "00:00")).toBe(true);
  expect(at("2027-01-10", "23:59")).toBe(false);
  expect(at(MONDAY, "07:59")).toBe(false);
  expect(at(MONDAY, "08:00")).toBe(true);
  // Chưa khai báo giờ thì chưa coi là xong trong ngày.
  const unknown = { ...lesson, session: "C" as const };
  expect(hasEnded(periodTimes, unknown, { date: MONDAY, time: "23:59" })).toBe(false);
  expect(hasEnded(periodTimes, unknown, { date: TUESDAY, time: "00:00" })).toBe(true);
});
