import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { now } from "./now";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("E2E_TODAY", "");
  vi.stubEnv("E2E_NOW", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("tính theo giờ Việt Nam, nửa đêm là 00:00", () => {
  vi.setSystemTime(new Date("2027-01-10T17:05:00Z"));
  expect(now()).toEqual({ date: "2027-01-11", time: "00:05" });
  vi.setSystemTime(new Date("2027-01-11T09:35:59Z"));
  expect(now()).toEqual({ date: "2027-01-11", time: "16:35" });
});

it("ghi đè được giờ; chỉ đặt ngày thì giờ là 12:00", () => {
  vi.setSystemTime(new Date("2027-01-11T09:35:00Z"));
  vi.stubEnv("E2E_TODAY", "2027-01-13");
  expect(now()).toEqual({ date: "2027-01-13", time: "12:00" });
  vi.stubEnv("E2E_NOW", "08:51");
  expect(now()).toEqual({ date: "2027-01-13", time: "08:51" });
  vi.stubEnv("E2E_NOW", "25:00");
  expect(now().time).toBe("12:00");
});

it("bỏ qua ghi đè khi chạy thật", () => {
  vi.setSystemTime(new Date("2027-01-11T09:35:00Z"));
  vi.stubEnv("E2E_TODAY", "2027-01-13");
  vi.stubEnv("E2E_NOW", "08:51");
  vi.stubEnv("NODE_ENV", "production");
  expect(now()).toEqual({ date: "2027-01-11", time: "16:35" });
});
