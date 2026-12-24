/**
 * Đăng nhập cho mọi spec. Phiên của từng vai trò được lưu vào `test-results/auth-<PORT>/` và dùng lại,
 * nên chạy nhiều spec không chạm giới hạn số lần đăng nhập.
 *
 *     await loginAs(page, "admin");
 *     await page.goto("/phan-cong");
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, request, type Page } from "@playwright/test";
import { SEED_ACCOUNTS } from "../../src/db/seed-accounts";

export type Role = keyof typeof SEED_ACCOUNTS;
type StorageState = Awaited<ReturnType<import("@playwright/test").BrowserContext["storageState"]>>;

let ipCounter = 0;

/**
 * Địa chỉ IP giả, mỗi lần một khác. Better Auth giới hạn đăng nhập theo `x-forwarded-for`, nên mỗi
 * kịch bản dùng địa chỉ riêng để không chặn lẫn nhau.
 */
export function uniqueIp(): string {
  ipCounter += 1;
  return `10.${process.pid % 250}.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`;
}

/** Gọi trước khi đăng nhập qua giao diện. */
export async function setOwnIp(page: Page): Promise<void> {
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": uniqueIp() });
}

export function authStatePath(role: Role): string {
  return path.join("test-results", `auth-${process.env.PORT}`, `${role}.json`);
}

/** Trả về đường dẫn file `storageState` còn hiệu lực của vai trò, đăng nhập lại khi cần. */
export async function ensureAuthState(role: Role): Promise<string> {
  const baseURL = process.env.BETTER_AUTH_URL!;
  const file = authStatePath(role);

  if (existsSync(file)) {
    // File của lần chạy trước trỏ tới cơ sở dữ liệu đã bị tạo lại.
    const saved = await request.newContext({ baseURL, storageState: file });
    const response = await saved.get("/api/auth/get-session");
    const alive = response.ok() && (await response.json()) !== null;
    await saved.dispose();
    if (alive) return file;
  }

  const { email, password } = SEED_ACCOUNTS[role];
  const context = await request.newContext({
    baseURL,
    extraHTTPHeaders: { origin: baseURL, "x-forwarded-for": uniqueIp() },
  });
  const response = await context.post("/api/auth/sign-in/email", { data: { email, password } });
  expect(response.ok(), `đăng nhập vai trò ${role}`).toBe(true);
  await context.storageState({ path: file });
  await context.dispose();
  return file;
}

/** Đặt phiên của vai trò vào trình duyệt của `page`. Không tự mở trang nào. */
export async function loginAs(page: Page, role: Role): Promise<void> {
  const state = JSON.parse(readFileSync(await ensureAuthState(role), "utf8")) as StorageState;
  await page.context().clearCookies();
  await page.context().addCookies(state.cookies);
}

/** Điền và gửi biểu mẫu đang mở ở `/dang-nhap`. */
export async function submitLogin(page: Page, email: string, password: string): Promise<void> {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Mật khẩu").fill(password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
}
