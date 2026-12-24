import { describe, expect, it } from "vitest";

import { allowedStatuses, canEditDate, nextStatus } from "./attendance-rules";
import { planEnrollment, roomOverflows } from "./enrollment-rules";

const open = { id: 1, fromDate: "2026-09-07", toDate: null };
const bounded = { id: 2, fromDate: "2026-09-07", toDate: "2027-05-22" };

describe("planEnrollment", () => {
  it("đóng bản đang mở vào hôm trước ngày bắt đầu mới", () => {
    for (const toDate of [null, "2027-03-01"]) {
      expect(planEnrollment([open], { fromDate: "2027-02-01", toDate })).toEqual({
        ok: true,
        close: [{ id: 1, toDate: "2027-01-31" }],
        replace: null,
      });
    }
  });

  it("bản mới phủ hết phần còn lại của bản có hạn thì đóng bản cũ", () => {
    for (const toDate of [bounded.toDate, "2027-06-30", null]) {
      expect(planEnrollment([bounded], { fromDate: "2027-02-01", toDate })).toMatchObject({
        ok: true,
        close: [{ id: 2, toDate: "2027-01-31" }],
      });
    }
  });

  it("cùng ngày bắt đầu và phủ hết thì cập nhật bản đó", () => {
    expect(planEnrollment([bounded], { fromDate: bounded.fromDate, toDate: null })).toEqual({
      ok: true,
      close: [],
      replace: 2,
    });
  });

  it("từ chối khi không phủ hết, bắt đầu trước bản cũ, hoặc đang sửa", () => {
    for (const [existing, next, editing] of [
      [bounded, { fromDate: "2027-02-01", toDate: "2027-03-01" }, null],
      [bounded, { fromDate: bounded.fromDate, toDate: "2027-03-01" }, null],
      [open, { fromDate: open.fromDate, toDate: "2027-03-01" }, null],
      [open, { fromDate: "2026-09-01", toDate: null }, null],
      [open, { fromDate: "2027-02-01", toDate: null }, 9],
    ] as const) {
      expect(planEnrollment([existing], next, editing).ok).toBe(false);
    }
  });

  it("không chồng thì không đóng gì, và không tự xét chính bản đang sửa", () => {
    expect(planEnrollment([bounded], { fromDate: "2027-05-23", toDate: null })).toEqual({
      ok: true,
      close: [],
      replace: null,
    });
    expect(planEnrollment([bounded], { fromDate: "2026-09-08", toDate: null }, 2).ok).toBe(true);
  });
});

describe("roomOverflows", () => {
  const enrollment = (id: number, fromDate = "2027-01-01") => ({
    id,
    studentId: id,
    fromDate,
    toDate: null,
    weekdays: [2, 3, 4, 5, 6],
    mealLocationId: 1,
    sleepLocationId: null,
    dietNote: null,
  });
  const rooms = [{ id: 1, name: "Phòng ăn", capacity: 1 }];

  it("cảnh báo cả đăng ký bắt đầu trong tương lai, bỏ qua em đã nghỉ", () => {
    const rows = [enrollment(1), enrollment(2, "2027-03-01")];
    expect(roomOverflows("2027-01-13", rows, new Set([1, 2]), rooms)).toMatchObject([
      { count: 2, capacity: 1, date: "2027-03-01" },
    ]);
    expect(roomOverflows("2027-01-13", rows, new Set([1]), rooms)).toEqual([]);
  });
});

describe("điểm danh", () => {
  it("ngày tương lai chỉ có mặt hoặc vắng có phép", () => {
    const allowed = allowedStatuses("2027-01-14", "2027-01-13");
    expect(allowed).toEqual(["present", "excused"]);
    expect(nextStatus("excused", allowed)).toBe("present");
    expect(nextStatus("excused", allowedStatuses("2027-01-13", "2027-01-13"))).toBe("unexcused");
  });

  it("GV không sửa được ngày đã qua, BGH thì được", () => {
    expect(canEditDate("staff", "2027-01-12", "2027-01-13")).toBe(false);
    expect(canEditDate("staff", "2027-01-13", "2027-01-13")).toBe(true);
    expect(canEditDate("admin", "2026-10-01", "2027-01-13")).toBe(true);
  });
});
