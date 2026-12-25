import { describe, expect, it } from "vitest";
import { holidayOn, isHoliday, teachingDates, teachingDays } from "./holidays";
import { createSchedule } from "./schedule";

const TET = { name: "Tết Nguyên đán", fromDate: "2027-02-03", toDate: "2027-02-16" };
const LABOUR_DAY = { name: "Nghỉ lễ 30/4", fromDate: "2027-04-30", toDate: "2027-04-30" };
const holidays = [TET, LABOUR_DAY];

describe("ngày nghỉ", () => {
  it("tính cả ngày đầu và ngày cuối", () => {
    expect(holidayOn("2027-02-02", holidays)).toBeNull();
    expect(holidayOn("2027-02-03", holidays)).toBe(TET);
    expect(holidayOn("2027-02-16", holidays)).toBe(TET);
    expect(holidayOn("2027-02-17", holidays)).toBeNull();
    expect(isHoliday("2027-04-30", holidays)).toBe(true);
    expect(isHoliday("2027-05-01", holidays)).toBe(false);
    expect(isHoliday("2027-02-10", [])).toBe(false);
  });

  it("đếm thứ Hai đến thứ Bảy, trừ ngày nghỉ", () => {
    // Thứ Hai 11/01 đến Chủ nhật 17/01.
    expect(teachingDays("2027-01-11", "2027-01-17", holidays)).toBe(6);
    expect(teachingDays("2027-01-17", "2027-01-17", holidays)).toBe(0);
    expect(teachingDays("2027-01-11", "2027-01-11", holidays)).toBe(1);
    // Hai tuần Tết có hai Chủ nhật, chúng không bị trừ thêm lần nữa.
    expect(teachingDays("2027-02-01", "2027-02-21", [])).toBe(18);
    expect(teachingDays("2027-02-01", "2027-02-21", holidays)).toBe(6);
    // Khoảng bị ngược thì không có ngày nào.
    expect(teachingDays("2027-01-12", "2027-01-11", holidays)).toBe(0);
  });

  it("hai ngày nghỉ khai chồng nhau chỉ trừ một lần", () => {
    const inside = { name: "Mùng 1", fromDate: "2027-02-06", toDate: "2027-02-06" };
    expect(teachingDays("2027-02-01", "2027-02-21", [TET, inside])).toBe(6);
  });

  it("liệt kê đúng các ngày dạy", () => {
    expect(teachingDates("2027-04-29", "2027-05-03", holidays)).toEqual([
      "2027-04-29",
      "2027-05-01",
      "2027-05-03",
    ]);
  });
});

describe("createSchedule với ngày nghỉ", () => {
  const slot = {
    id: 1,
    versionId: 7,
    assignmentId: 1,
    classId: 1,
    staffId: 1,
    weekday: 4,
    session: "S" as const,
    period: 1,
  };
  const schedule = createSchedule({
    semesters: [{ id: 2, startDate: "2027-01-11", endDate: "2027-05-22" }],
    versions: [{ id: 7, semesterId: 2, effectiveFrom: "2027-01-11", status: "published" }],
    slots: [slot],
    holidays,
  });

  it("ngày nghỉ không có tiết nhưng vẫn biết bản TKB áp dụng", () => {
    // Các ngày thứ Tư.
    expect(schedule.slotsOn("2027-01-27")).toEqual([slot]);
    expect(schedule.slotsOn("2027-02-03")).toEqual([]);
    expect(schedule.slotsOn("2027-02-10")).toEqual([]);
    expect(schedule.slotsOn("2027-02-17")).toEqual([slot]);
    expect(schedule.versionOn("2027-02-10")?.id).toBe(7);
  });
});
