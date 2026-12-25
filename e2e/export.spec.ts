/** Nút "Xuất Excel" trên từng trang tải được file mở được; quyền và tham số của sáu route. */
import Database from "better-sqlite3";
import ExcelJS from "exceljs";
import { expect, test, type Page } from "@playwright/test";

import { loginAs } from "./helpers/auth";
import { resetData } from "./helpers/data";

test.beforeAll(resetData);

function firstId(sql: string): number {
  const db = new Database(process.env.DATABASE_PATH!, { readonly: true });
  try {
    return db.prepare(sql).pluck().get() as number;
  } finally {
    db.close();
  }
}

const routes = () => {
  const semesterId = firstId("SELECT id FROM semesters WHERE is_current = 1");
  const versionId = firstId("SELECT id FROM timetable_versions");
  return [
    `phan-cong?semesterId=${semesterId}`,
    `tong-hop-tiet?semesterId=${semesterId}`,
    `thoi-khoa-bieu?versionId=${versionId}&view=lop`,
    "day-thay?from=2027-01-01&to=2027-01-31",
    "cong-truc?month=2027-01",
    "suat-an?date=2027-01-13",
  ].map((item) => `/api/export/${item}`);
};

async function exportFrom(page: Page, url: string, fileName: RegExp) {
  await page.goto(url);
  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { name: "Xuất Excel" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(fileName);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await download.path());
  expect(workbook.worksheets.length).toBeGreaterThan(0);
  expect(workbook.worksheets[0].getCell("A1").value).toBeTruthy();
  return workbook;
}

test("BGH xuất file ở từng trang", async ({ page }) => {
  await loginAs(page, "admin");
  await exportFrom(page, "/phan-cong?tab=lop", /^phan-cong-hk2-2026-2027\.xlsx$/);
  await exportFrom(page, "/phan-cong?tab=giao-vien", /^tong-hop-tiet-hk2-2026-2027\.xlsx$/);
  await exportFrom(page, "/thoi-khoa-bieu", /^thoi-khoa-bieu-lop-.*\.xlsx$/);
  await exportFrom(page, "/thoi-khoa-bieu?xem=gv", /^thoi-khoa-bieu-giao-vien-.*\.xlsx$/);
  await exportFrom(page, "/day-thay?tab=tong-hop", /^day-thay-2027-01-01-den-2027-01-31\.xlsx$/);
  await exportFrom(page, "/ban-tru/cong-truc?thang=2027-01", /^cong-truc-2027-01\.xlsx$/);
  await exportFrom(page, "/ban-tru/diem-danh?ngay=2027-01-13", /^suat-an-2027-01-13\.xlsx$/);
});

test("GV nhận 403 ở cả sáu route", async ({ page }) => {
  await loginAs(page, "homeroomTeacher");
  for (const url of routes()) {
    const response = await page.request.get(url);
    expect(response.status(), url).toBe(403);
    expect(await response.text()).toContain("Ban giám hiệu");
  }
});

test("chưa đăng nhập không tải được", async ({ request }) => {
  for (const url of routes()) {
    const stale = await request.get(url, {
      headers: { cookie: "better-auth.session_token=khong-hop-le" },
      maxRedirects: 0,
    });
    expect(stale.status(), url).toBe(401);
    const anonymous = await request.get(url, { maxRedirects: 0 });
    expect(anonymous.status(), url).toBe(401);
  }
});

test("phân công và tổng hợp tiết xuất theo ngày đang xem", async ({ page }) => {
  await loginAs(page, "admin");
  for (const url of routes().slice(0, 2)) {
    expect((await page.request.get(`${url}&ngay=2027-03-01`)).status(), url).toBe(200);
    expect((await page.request.get(`${url}&ngay=01-03-2027`)).status(), url).toBe(400);
  }
});

test("tham số sai trả 400, không tìm thấy trả 404", async ({ page }) => {
  await loginAs(page, "admin");
  for (const url of routes()) {
    const response = await page.request.get(url.replace(/\?.*/, "?sai=1"));
    expect(response.status(), url).toBe(400);
  }
  const missing = await page.request.get("/api/export/phan-cong?semesterId=999");
  expect(missing.status()).toBe(404);
});
