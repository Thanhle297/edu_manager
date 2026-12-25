import { afterEach, describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  clampToSemester,
  diffDays,
  eachDate,
  formatDate,
  isDateInRange,
  isValidDate,
  isValidMonth,
  monthOf,
  monthRange,
  sessionLabel,
  timesOverlap,
  toLocalDate,
  toMinutes,
  weekDates,
  weekdayLabel,
  weekdayOf,
  weekStart,
} from "./dates";

describe("thứ và tuần", () => {
  it("quy ước 2-7 là thứ Hai đến thứ Bảy, 8 là Chủ nhật", () => {
    // 21/12/2026 là thứ Hai.
    expect(weekDates("2026-12-21").map(weekdayOf)).toEqual([2, 3, 4, 5, 6, 7, 8]);
  });

  it("tuần bắt đầu thứ Hai, Chủ nhật thuộc tuần trước đó", () => {
    expect(weekStart("2026-12-21")).toBe("2026-12-21");
    expect(weekStart("2026-12-25")).toBe("2026-12-21");
    expect(weekStart("2026-12-27")).toBe("2026-12-21");
    expect(weekStart("2026-12-28")).toBe("2026-12-28");
  });

  it("tuần vắt qua cuối năm", () => {
    expect(weekDates("2027-01-01")).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
  });

  it("tên thứ và buổi", () => {
    expect(weekdayLabel(2)).toBe("Thứ Hai");
    expect(weekdayLabel(8)).toBe("Chủ nhật");
    expect(weekdayLabel(9)).toBe("Thứ 9");
    expect(sessionLabel("S")).toBe("sáng");
    expect(sessionLabel("C")).toBe("chiều");
  });
});

describe("cộng trừ ngày", () => {
  it("qua cuối năm và năm nhuận", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(diffDays("2028-02-01", "2028-03-01")).toBe(29);
    expect(diffDays("2027-03-01", "2027-02-01")).toBe(-28);
  });

  it("eachDate tính cả hai đầu và rỗng khi khoảng bị ngược", () => {
    expect(eachDate("2028-02-28", "2028-03-01")).toEqual([
      "2028-02-28",
      "2028-02-29",
      "2028-03-01",
    ]);
    expect(eachDate("2027-01-05", "2027-01-05")).toEqual(["2027-01-05"]);
    expect(eachDate("2027-01-05", "2027-01-04")).toEqual([]);
  });

  it("isDateInRange tính cả hai đầu, chấp nhận không có hạn cuối", () => {
    expect(isDateInRange("2027-01-05", "2027-01-05", "2027-01-05")).toBe(true);
    expect(isDateInRange("2027-01-06", "2027-01-01", "2027-01-05")).toBe(false);
    expect(isDateInRange("2026-12-31", "2027-01-01", null)).toBe(false);
    expect(isDateInRange("2030-01-01", "2027-01-01", null)).toBe(true);
  });
});

describe("clampToSemester", () => {
  it("ngày trong học kỳ giữ nguyên, ngoài học kỳ thì lấy ngày đầu hoặc ngày cuối", () => {
    const semester = { startDate: "2027-01-11", endDate: "2027-05-22" };
    expect(clampToSemester("2027-03-01", semester)).toBe("2027-03-01");
    expect(clampToSemester("2027-01-11", semester)).toBe("2027-01-11");
    expect(clampToSemester("2026-12-25", semester)).toBe("2027-01-11");
    expect(clampToSemester("2027-06-01", semester)).toBe("2027-05-22");
  });
});

describe("tháng", () => {
  it("ngày đầu, ngày cuối, kể cả tháng 2 năm nhuận và tháng 12", () => {
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthRange("2027-02")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("cộng tháng qua năm và lấy tháng của ngày", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(monthOf("2026-12-31")).toBe("2026-12");
  });
});

describe("kiểm tra dữ liệu vào", () => {
  it("nhận ngày có thật, từ chối ngày sai", () => {
    expect(isValidDate("2028-02-29")).toBe(true);
    for (const bad of ["2027-02-29", "2027-13-01", "2027-1-1", "01/01/2027", ""]) {
      expect(isValidDate(bad), bad).toBe(false);
    }
    expect(isValidMonth("2027-01")).toBe(true);
    expect(isValidMonth("2027-13")).toBe(false);
  });

  it("báo lỗi tiếng Việt khi ngày, tháng hoặc giờ sai", () => {
    expect(() => addDays("2027-02-29", 1)).toThrow("Ngày không hợp lệ");
    expect(() => monthRange("2027-1")).toThrow("Tháng không hợp lệ");
    expect(() => toMinutes("7:00")).toThrow("Giờ không hợp lệ");
    expect(() => toMinutes("24:00")).toThrow("Giờ không hợp lệ");
  });
});

describe("giờ", () => {
  const range = (startTime: string, endTime: string) => ({ startTime, endTime });

  it("đổi ra phút và so chồng giờ, chạm mép không tính là chồng", () => {
    expect(toMinutes("07:45")).toBe(465);
    expect(timesOverlap(range("10:30", "11:15"), range("11:00", "12:00"))).toBe(true);
    expect(timesOverlap(range("11:00", "12:00"), range("11:15", "11:30"))).toBe(true);
    expect(timesOverlap(range("10:15", "11:00"), range("11:00", "12:00"))).toBe(false);
    expect(timesOverlap(range("11:00", "12:00"), range("10:15", "11:00"))).toBe(false);
  });
});

describe("múi giờ", () => {
  const original = process.env.TZ;
  afterEach(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  it.each([
    ["Asia/Ho_Chi_Minh", -420],
    ["America/Los_Angeles", 480],
    ["Pacific/Kiritimati", -840],
    ["UTC", 0],
  ])("kết quả không đổi khi máy chạy ở %s", (timeZone, offset) => {
    process.env.TZ = timeZone;
    // Chắc chắn múi giờ của tiến trình đã đổi thật, nếu không test này vô nghĩa.
    expect(new Date(Date.UTC(2027, 0, 1)).getTimezoneOffset()).toBe(offset);

    expect(weekdayOf("2027-01-01")).toBe(6);
    expect(weekStart("2027-01-03")).toBe("2026-12-28");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    // Ngày đổi giờ mùa hè ở Mỹ (14/03/2027) chỉ dài 23 giờ.
    expect(eachDate("2027-03-13", "2027-03-15")).toHaveLength(3);
    expect(monthRange("2027-03").to).toBe("2027-03-31");
    expect(formatDate("2027-01-05")).toBe("05/01/2027");
    // 17:30 UTC ngày 31/12 đã sang 00:30 ngày 01/01 ở Việt Nam.
    expect(toLocalDate(new Date("2026-12-31T17:30:00Z"))).toBe("2027-01-01");
    expect(toLocalDate(new Date("2026-12-31T16:59:59Z"))).toBe("2026-12-31");
  });
});
