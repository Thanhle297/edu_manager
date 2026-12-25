import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { SEED_ACCOUNTS } from "../src/db/seed-accounts";
import { loginAs, submitLogin, uniqueIp, setOwnIp } from "./helpers/auth";
import { resetData } from "./helpers/data";

/** Tài khoản GV02 do BGH tạo trong lúc chạy; các test sau dùng lại nên chạy theo thứ tự. */
const teacher = { email: "gv02@example.com", password: "" };

test.describe.configure({ mode: "serial" });
test.beforeAll(resetData);

async function newPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await setOwnIp(page);
  return page;
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const loginAlert = (page: Page) => page.locator("form").getByRole("alert");

test("chưa đăng nhập bị chuyển về trang đăng nhập", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/dang-nhap$/);

  await page.goto("/tai-khoan");
  await expect(page).toHaveURL(/\/dang-nhap\?tiep=%2Ftai-khoan$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("dang-nhap.png") });
});

test("cookie phiên giả không qua được kiểm tra quyền", async ({ page, baseURL }) => {
  await page.context().addCookies([
    { name: "better-auth.session_token", value: "gia.mao", url: baseURL! },
  ]);
  await page.goto("/tai-khoan");
  await expect(page).toHaveURL(/\/dang-nhap$/);
});

test("sai mật khẩu báo lỗi", async ({ page }) => {
  await setOwnIp(page);
  await page.goto("/dang-nhap");
  await submitLogin(page, SEED_ACCOUNTS.admin.email, "sai-mat-khau");
  await expect(loginAlert(page)).toHaveText("Email hoặc mật khẩu không đúng.");
  await expect(page).toHaveURL(/\/dang-nhap$/);
});

test("đăng nhập xong quay lại đúng trang, đăng xuất được", async ({ page }) => {
  await setOwnIp(page);
  await page.goto("/tai-khoan");
  await submitLogin(page, SEED_ACCOUNTS.admin.email, SEED_ACCOUNTS.admin.password);
  await expect(page).toHaveURL(/\/tai-khoan$/);
  await expect(page.getByRole("heading", { name: "Tài khoản" })).toBeVisible();

  await page.getByRole("button", { name: "Đăng xuất" }).click();
  await expect(page).toHaveURL(/\/dang-nhap$/);
  await page.goto("/tai-khoan");
  await expect(page).toHaveURL(/\/dang-nhap\?tiep=/);
});

for (const target of ["//evil.example/x", "/\\evil.example", "https://evil.example"]) {
  test(`tham số tiep=${target} không đưa ra ngoài`, async ({ page, baseURL }) => {
    const outside: string[] = [];
    await page.route((url) => url.hostname === "evil.example", (route) => {
      outside.push(route.request().url());
      return route.abort();
    });
    await setOwnIp(page);
    await page.goto(`/dang-nhap?tiep=${encodeURIComponent(target)}`);
    await submitLogin(page, SEED_ACCOUNTS.admin.email, SEED_ACCOUNTS.admin.password);
    // Trang gốc chuyển BGH tới /tong-quan (task sau mới làm).
    await expect(page).toHaveURL(`${baseURL}/tong-quan`);
    expect(outside).toEqual([]);
  });
}

test("giới hạn số lần đăng nhập sai", async ({ page }) => {
  const ip = uniqueIp();
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": ip });
  await page.goto("/dang-nhap");
  const statuses = await page.evaluate(async () => {
    const result: number[] = [];
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const response = await fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "khong-co@example.com", password: "sai-mat-khau" }),
      });
      result.push(response.status);
    }
    return result;
  });
  expect(statuses).toEqual(Array(30).fill(401));
  await submitLogin(page, "khong-co@example.com", "sai-mat-khau");
  await expect(loginAlert(page)).toContainText("quá nhiều lần");
});

test("layout BGH: đủ menu, chọn học kỳ được lưu, địa chỉ sai báo tiếng Việt", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto("/tai-khoan");
  const menu = page.getByRole("navigation", { name: "Menu quản trị" });
  for (const [name, href] of [
    ["Tổng quan", "/tong-quan"],
    ["Phân công", "/phan-cong"],
    ["Thời khóa biểu", "/thoi-khoa-bieu"],
    ["Dạy thay", "/day-thay"],
    ["Lịch trực", "/ban-tru/truc"],
    ["Công trực", "/ban-tru/cong-truc"],
    ["Học sinh", "/ban-tru/hoc-sinh"],
    ["Điểm danh", "/ban-tru/diem-danh"],
    ["Cấu hình", "/ban-tru/cau-hinh"],
    ["Nhân sự", "/nhan-su"],
    ["Danh mục", "/danh-muc"],
    ["Tài khoản", "/tai-khoan"],
  ]) {
    await expect(menu.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
  }
  // Admin thử không gắn nhân sự nên không có lịch riêng.
  await expect(page.getByRole("link", { name: "Lịch của tôi" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("admin.png") });

  const semester = page.getByRole("combobox", { name: "Học kỳ" });
  await expect(semester).toContainText("Học kỳ 2");
  await semester.click();
  await page.getByRole("option", { name: /Học kỳ 1/ }).click();
  await expect(semester).toContainText("Học kỳ 1");
  await page.reload();
  await expect(semester).toContainText("Học kỳ 1");

  await page.setViewportSize({ width: 375, height: 740 });
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: test.info().outputPath("admin-375.png") });
  await page.getByRole("button", { name: "Mở menu" }).click();
  await expect(menu.getByRole("link", { name: "Phân công" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("admin-375-menu.png") });
  await menu.getByRole("link", { name: "Phân công" }).click();
  await expect(page).toHaveURL(/\/phan-cong$/);
  await expect(page.getByRole("heading", { level: 1, name: /Phân công/ })).toBeVisible();

  await page.goto("/khong-co-trang-nay");
  await expect(page.getByRole("heading", { name: "Không tìm thấy trang" })).toBeVisible();
});

test("GV vào trang quản trị bị chặn", async ({ page }) => {
  await loginAs(page, "homeroomTeacher");
  await page.goto("/tai-khoan");
  await expect(page.getByRole("heading", { name: "Bạn không có quyền" })).toBeVisible();
  await expect(page.getByText(SEED_ACCOUNTS.admin.email)).toHaveCount(0);

  const api = await page.request.get("/api/auth/admin/list-users");
  expect(api.status()).toBe(403);
});

test("gọi thẳng API đăng ký bị từ chối", async ({ request, baseURL }) => {
  const account = { email: "la@example.com", password: randomUUID(), name: "Người lạ" };
  const signUp = await request.post("/api/auth/sign-up/email", {
    data: account,
    headers: { origin: baseURL!, "x-forwarded-for": uniqueIp() },
  });
  expect(signUp.status()).toBe(404);
  const signIn = await request.post("/api/auth/sign-in/email", {
    data: account,
    headers: { origin: baseURL!, "x-forwarded-for": uniqueIp() },
  });
  expect(signIn.status()).toBe(401);
});

test("BGH tạo tài khoản GV và GV đó đăng nhập được", async ({ page, browser }) => {
  await loginAs(page, "admin");
  await page.goto("/tai-khoan");
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo tài khoản" });

  // Gửi khi chưa điền: lỗi hiện cạnh ô nhập.
  await dialog.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(dialog.getByText("Tài khoản giáo viên cần gắn với một nhân sự.")).toBeVisible();
  await expect(dialog.getByText("Chưa nhập họ tên.")).toBeVisible();

  await dialog.getByRole("combobox", { name: "Nhân sự" }).click();
  // Nhân sự đã có tài khoản không nằm trong danh sách.
  await expect(page.getByRole("option", { name: /^GV01 / })).toHaveCount(0);
  await page.getByRole("option", { name: /^GV02 / }).click();
  await expect(dialog.getByLabel("Email đăng nhập")).toHaveValue(teacher.email);
  await expect(dialog.getByLabel("Họ tên")).not.toHaveValue("");

  await dialog.getByRole("button", { name: "Tạo ngẫu nhiên" }).click();
  teacher.password = await dialog.getByLabel("Mật khẩu tạm").inputValue();
  expect(teacher.password).toHaveLength(12);
  await dialog.getByRole("button", { name: "Tạo tài khoản" }).click();

  await expect(page.getByTestId("mat-khau-tam")).toHaveText(teacher.password);
  await page.getByRole("button", { name: "Đã ghi lại" }).click();
  await expect(page.getByTestId("mat-khau-tam")).toHaveCount(0);
  await expect(page.getByRole("row", { name: new RegExp(teacher.email) })).toContainText("GV02");
  await page.screenshot({ path: test.info().outputPath("tai-khoan.png") });

  const own = await newPage(browser);
  await own.goto("/dang-nhap");
  await submitLogin(own, teacher.email, teacher.password);
  await expect(own).toHaveURL(/\/lich-cua-toi$/);
  await own.context().close();
});

test("GV dùng menu ở khung 375px và đổi mật khẩu, phiên khác bị thu hồi", async ({ browser }) => {
  const phone = await newPage(browser);
  const other = await newPage(browser);
  for (const page of [phone, other]) {
    await page.goto("/dang-nhap?tiep=%2Fdoi-mat-khau");
    await submitLogin(page, teacher.email, teacher.password);
    await expect(page).toHaveURL(/\/doi-mat-khau$/);
  }

  await phone.setViewportSize({ width: 375, height: 740 });
  const menu = phone.getByRole("navigation", { name: "Menu giáo viên" });
  await expect(menu.getByRole("link")).toHaveCount(3);
  for (const link of await menu.getByRole("link").all()) {
    const box = (await link.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.y + box.height).toBeLessThanOrEqual(740);
    expect(box.y).toBeGreaterThan(600);
  }
  await expectNoHorizontalScroll(phone);
  await phone.screenshot({ path: test.info().outputPath("giao-vien-375.png") });

  const next = `${teacher.password}-moi`;
  await phone.getByLabel("Mật khẩu hiện tại").fill("sai-mat-khau");
  await phone.getByLabel("Mật khẩu mới", { exact: true }).fill(next);
  await phone.getByLabel("Nhập lại mật khẩu mới").fill(next);
  await phone.getByRole("button", { name: "Đổi mật khẩu" }).click();
  await expect(phone.getByText("Mật khẩu hiện tại không đúng.")).toBeVisible();

  await phone.getByLabel("Mật khẩu hiện tại").fill(teacher.password);
  await phone.getByRole("button", { name: "Đổi mật khẩu" }).click();
  await expect(phone.getByRole("main").getByRole("status")).toContainText("Đã đổi mật khẩu");
  teacher.password = next;

  await phone.reload();
  await expect(phone).toHaveURL(/\/doi-mat-khau$/);
  await other.reload();
  await expect(other).toHaveURL(/\/dang-nhap/);

  await menu.getByRole("link", { name: "Lịch của tôi" }).click();
  await expect(phone).toHaveURL(/\/lich-cua-toi$/);
  await phone.context().close();
  await other.context().close();
});

test("tài khoản bị khóa mất quyền ngay; đặt lại mật khẩu đăng xuất phiên cũ", async ({
  page,
  browser,
}) => {
  const own = await newPage(browser);
  await own.goto("/dang-nhap?tiep=%2Fdoi-mat-khau");
  await submitLogin(own, teacher.email, teacher.password);
  await expect(own).toHaveURL(/\/doi-mat-khau$/);

  await loginAs(page, "admin");
  await page.goto("/tai-khoan");
  const row = page.getByRole("row", { name: new RegExp(teacher.email) });
  await row.getByRole("button", { name: `Khóa ${teacher.email}` }).click();
  const actionRequest = page.waitForRequest((item) => "next-action" in item.headers());
  await page.getByRole("button", { name: "Khóa tài khoản" }).click();
  const lockRequest = await actionRequest;
  await expect(row).toContainText("Đã khóa");

  await own.reload();
  await expect(own).toHaveURL(/\/dang-nhap/);
  await submitLogin(own, teacher.email, teacher.password);
  await expect(loginAlert(own)).toContainText("bị khóa");

  await row.getByRole("button", { name: `Mở khóa ${teacher.email}` }).click();
  await page.getByRole("button", { name: "Mở khóa", exact: true }).click();
  await expect(row).toContainText("Đang dùng");

  // Gửi lại đúng Server Action "khóa" bằng phiên giáo viên: bị từ chối, dữ liệu không đổi.
  const attacker = await newPage(browser);
  await loginAs(attacker, "homeroomTeacher");
  const replay = await attacker.request.post(lockRequest.url(), {
    headers: {
      "next-action": lockRequest.headers()["next-action"],
      "content-type": lockRequest.headers()["content-type"],
      accept: "text/x-component",
      origin: new URL(lockRequest.url()).origin,
    },
    data: lockRequest.postData()!,
  });
  expect(await replay.text()).toContain("Chức năng này chỉ dành cho Ban giám hiệu.");
  await page.reload();
  await expect(row).toContainText("Đang dùng");
  await attacker.context().close();

  await own.goto("/dang-nhap?tiep=%2Fdoi-mat-khau");
  await submitLogin(own, teacher.email, teacher.password);
  await expect(own).toHaveURL(/\/doi-mat-khau$/);

  await row.getByRole("button", { name: `Đặt lại mật khẩu ${teacher.email}` }).click();
  const dialog = page.getByRole("dialog", { name: "Đặt lại mật khẩu" });
  await dialog.getByRole("button", { name: "Tạo ngẫu nhiên" }).click();
  teacher.password = await dialog.getByLabel("Mật khẩu tạm").inputValue();
  await dialog.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
  await expect(page.getByTestId("mat-khau-tam")).toHaveText(teacher.password);

  await own.reload();
  await expect(own).toHaveURL(/\/dang-nhap/);
  await submitLogin(own, teacher.email, teacher.password);
  await expect(own).toHaveURL(/\/(lich-cua-toi)?$/);
  await own.context().close();
});

test("script create-admin tạo được BGH khi đã có tài khoản khác", async ({ page }) => {
  const email = "bgh2@example.com";
  const password = randomUUID();
  const run = (lines: string[], extra: string[] = []) =>
    spawnSync(
      "node_modules/.bin/tsx",
      [
        "--conditions=react-server",
        "scripts/create-admin.ts",
        "--email",
        email,
        "--name",
        "Phó hiệu trưởng",
        ...extra,
      ],
      { input: `${lines.join("\n")}\n`, encoding: "utf8" },
    );

  const short = run(["ngan", "ngan"]);
  expect(short.status).toBe(1);
  expect(short.stderr).toContain("Mật khẩu quá ngắn");

  const mismatch = run([password, `${password}x`]);
  expect(mismatch.status).toBe(1);
  expect(mismatch.stderr).toContain("không khớp");

  const argument = run([password, password], ["--password", password]);
  expect(argument.status).toBe(1);
  expect(argument.stderr).toContain("Tham số không hợp lệ");

  const created = run([password, password]);
  expect(created.status, created.stderr).toBe(0);
  expect(created.stdout).not.toContain(password);

  const duplicate = run([password, password]);
  expect(duplicate.status).toBe(1);
  expect(duplicate.stderr).toContain("đã có tài khoản");

  await setOwnIp(page);
  await page.goto("/dang-nhap?tiep=%2Ftai-khoan");
  await submitLogin(page, email, password);
  await expect(page).toHaveURL(/\/tai-khoan$/);
});
