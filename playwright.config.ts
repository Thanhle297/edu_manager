import { defineConfig, devices } from "@playwright/test";

/**
 * Mỗi cổng có cơ sở dữ liệu và thư mục build riêng để nhiều spec chạy song song:
 *   PORT=3105 npx playwright test e2e/catalog.spec.ts
 */
const port = Number(process.env.PORT || 3100);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`PORT không hợp lệ: ${process.env.PORT}`);
}
const baseURL = `http://localhost:${port}`;

export const e2eEnv = {
  PORT: String(port),
  DATABASE_PATH: `data/e2e-${port}.db`,
  NEXT_DIST_DIR: `.next-${port}`,
  NEXT_TSCONFIG_PATH: `tsconfig.e2e-${port}.json`,
  BETTER_AUTH_URL: baseURL,
  // Giá trị chỉ dùng cho kiểm thử, không dùng khi chạy thật.
  BETTER_AUTH_SECRET: "gia-tri-thu-chi-dung-cho-kiem-thu-e2e-0123456789",
  NEXT_TELEMETRY_DISABLED: "1",
  // Thứ Tư của tuần có lịch trực mẫu, để spec không phụ thuộc ngày chạy.
  E2E_TODAY: process.env.E2E_TODAY || "2027-01-13",
};

// Để spec và helper (chạy trong tiến trình Playwright) thấy cùng cấu hình với web.
Object.assign(process.env, e2eEnv);

export default defineConfig({
  testDir: "./e2e",
  outputDir: `test-results/${port}`,
  // Các spec dùng chung một file SQLite nên chạy tuần tự trong một cổng.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  // `next dev` biên dịch từng trang ở lần mở đầu tiên; máy tải nặng thì quá 5 giây mặc định.
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL,
    locale: "vi-VN",
    timezoneId: "Asia/Ho_Chi_Minh",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "node e2e/start-server.mjs",
    url: baseURL,
    env: e2eEnv,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
