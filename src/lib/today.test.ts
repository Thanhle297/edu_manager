import { afterEach, describe, expect, it, vi } from "vitest";
import { today } from "./today";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("today", () => {
  it("tính theo giờ Việt Nam", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-10T18:00:00Z"));
    vi.stubEnv("E2E_TODAY", "");
    expect(today()).toBe("2027-01-11");
  });

  it("cho ghi đè bằng E2E_TODAY khi không chạy thật", () => {
    vi.stubEnv("E2E_TODAY", "2027-01-13");
    expect(today()).toBe("2027-01-13");
  });

  it("bỏ qua ghi đè khi chạy thật hoặc ngày sai", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-11T03:00:00Z"));
    vi.stubEnv("E2E_TODAY", "2027-02-30");
    expect(today()).toBe("2027-01-11");
    vi.stubEnv("E2E_TODAY", "2027-01-13");
    vi.stubEnv("NODE_ENV", "production");
    expect(today()).toBe("2027-01-11");
  });
});
