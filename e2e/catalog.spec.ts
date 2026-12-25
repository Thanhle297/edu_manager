import { expect, test, type Locator, type Page } from "@playwright/test";
import Database from "better-sqlite3";
import { SEED_ACCOUNTS } from "../src/db/seed-accounts";
import { loginAs, setOwnIp, submitLogin } from "./helpers/auth";
import { resetData } from "./helpers/data";

// Các test dùng chung dữ liệu nên chạy theo thứ tự.
test.describe.configure({ mode: "serial" });
test.beforeAll(resetData);

async function shot(page: Page, name: string) {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
}

async function openAsAdmin(page: Page, path: string) {
  await loginAs(page, "admin");
  await page.goto(path);
}

async function choose(page: Page, scope: Page | Locator, label: string, option: string | RegExp) {
  await scope.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}

const row = (scope: Page | Locator, text: string | RegExp) =>
  scope.getByRole("row", { name: text });

/** Đọc, ghi thẳng file dữ liệu của lần chạy này để dựng tình huống giao diện chưa tạo được. */
function sql<T = unknown>(query: string, ...params: unknown[]): T[] {
  const db = new Database(process.env.DATABASE_PATH!);
  try {
    const statement = db.prepare(query);
    if (statement.reader) return statement.all(...params) as T[];
    statement.run(...params);
    return [];
  } finally {
    db.close();
  }
}

async function addClass(page: Page, name: string, room: string) {
  await page.getByRole("button", { name: "Thêm lớp" }).click();
  const dialog = page.getByRole("dialog", { name: "Thêm lớp" });
  await dialog.getByLabel("Tên lớp").fill(name);
  await dialog.getByLabel("Phòng").fill(room);
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog).toHaveCount(0);
}

test("GV gọi trang danh mục, nhân sự và Server Action đều bị chặn", async ({ page, browser }) => {
  await openAsAdmin(page, "/danh-muc?tab=to");
  await page.getByRole("button", { name: "Thêm tổ" }).click();
  const dialog = page.getByRole("dialog", { name: "Thêm tổ" });
  await dialog.getByLabel("Tên tổ").fill("Tổ thử");
  const requested = page.waitForRequest((item) => "next-action" in item.headers());
  await dialog.getByRole("button", { name: "Lưu" }).click();
  const request = await requested;
  await expect(row(page, /^Tổ thử/)).toBeVisible();
  await page.getByRole("button", { name: "Xóa tổ Tổ thử" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Xóa" }).click();
  await expect(row(page, /^Tổ thử/)).toHaveCount(0);

  const context = await browser.newContext();
  const teacher = await context.newPage();
  await loginAs(teacher, "homeroomTeacher");
  for (const path of ["/danh-muc", "/nhan-su", "/nhan-su/1"]) {
    await teacher.goto(path);
    await expect(teacher.getByRole("heading", { name: "Bạn không có quyền" })).toBeVisible();
  }
  const replay = await teacher.request.post(request.url(), {
    headers: {
      "next-action": request.headers()["next-action"],
      "content-type": request.headers()["content-type"],
      accept: "text/x-component",
      origin: new URL(request.url()).origin,
    },
    data: request.postData()!,
  });
  expect(await replay.text()).toContain("Chức năng này chỉ dành cho Ban giám hiệu.");
  await page.reload();
  await expect(row(page, /^Tổ thử/)).toHaveCount(0);
  await context.close();
});

test("thêm, sửa, xóa lớp; lớp đang dùng không xóa được", async ({ page }) => {
  await openAsAdmin(page, "/danh-muc?tab=lop");
  await addClass(page, "6C", "P105");
  await expect(row(page, /^6C 6 P105/)).toBeVisible();

  await page.getByRole("button", { name: "Sửa lớp 6C" }).click();
  const edit = page.getByRole("dialog", { name: "Sửa lớp" });
  await edit.getByLabel("Tên lớp").fill("6A");
  await edit.getByRole("button", { name: "Lưu" }).click();
  await expect(edit.getByText("Năm học này đã có lớp tên đó.")).toBeVisible();
  await edit.getByLabel("Tên lớp").fill("6C");
  await edit.getByLabel("Phòng").fill("P106");
  await edit.getByRole("button", { name: "Lưu" }).click();
  await expect(row(page, /^6C 6 P106/)).toBeVisible();

  // Tải lại vẫn ở đúng tab.
  await page.reload();
  await expect(row(page, /^6C 6 P106/)).toBeVisible();
  await shot(page, "lop");

  await page.getByRole("button", { name: "Xóa lớp 6C" }).click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByRole("button", { name: "Xóa" }).click();
  await expect(row(page, /^6C /)).toHaveCount(0);

  await page.getByRole("button", { name: "Xóa lớp 6A" }).click();
  await confirm.getByRole("button", { name: "Xóa" }).click();
  await expect(confirm.getByRole("alert")).toHaveText(
    /Lớp 6A đang có \d+ phân công, 10 học sinh, \d+ lượt chủ nhiệm, không xóa được\./,
  );
  await confirm.getByRole("button", { name: "Hủy" }).click();
  await expect(row(page, /^6A /)).toBeVisible();
});

test("môn đang dùng không xóa được; trùng mã bị báo", async ({ page }) => {
  await openAsAdmin(page, "/danh-muc?tab=mon");
  await page.getByRole("button", { name: "Xóa môn Toán" }).click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByRole("button", { name: "Xóa" }).click();
  await expect(confirm.getByRole("alert")).toHaveText(
    /Môn Toán đang có \d+ phân công, \d+ dòng chương trình, \d+ giáo viên đăng ký dạy, không xóa được\./,
  );
  await shot(page, "mon-khong-xoa-duoc");
  await confirm.getByRole("button", { name: "Hủy" }).click();

  await page.getByRole("button", { name: "Thêm môn" }).click();
  const dialog = page.getByRole("dialog", { name: "Thêm môn" });
  await dialog.getByLabel("Mã môn").fill("toan");
  await dialog.getByLabel("Tên môn").fill("Toán nâng cao");
  await dialog.getByLabel("Tên ngắn").fill("TNC");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog.getByText("Mã môn đã được dùng.")).toBeVisible();
});

test("lưu lưới chương trình", async ({ page }) => {
  await openAsAdmin(page, "/danh-muc?tab=chuong-trinh");
  const total = page.getByTestId("tong-khoi-6");
  await expect(total).toHaveText("29");
  const save = page.getByRole("button", { name: "Lưu chương trình" });

  await page.getByLabel("Ngữ văn khối 6").fill("1,3");
  await expect(save).toBeDisabled();
  await page.getByLabel("Ngữ văn khối 6").fill("4,5");
  await page.getByLabel("Nội dung giáo dục địa phương khối 6").fill("");
  await expect(total).toHaveText("28,5");
  await save.click();
  await expect(page.getByText("Đã lưu chương trình.")).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Ngữ văn khối 6")).toHaveValue("4,5");
  await expect(page.getByLabel("Nội dung giáo dục địa phương khối 6")).toHaveValue("");
  await expect(total).toHaveText("28,5");
  await shot(page, "chuong-trinh");
});

test("đổi học kỳ hiện tại", async ({ page }) => {
  await openAsAdmin(page, "/danh-muc");
  const header = page.getByRole("combobox", { name: "Học kỳ" });
  await expect(header).toContainText("Học kỳ 2");
  await page.getByRole("button", { name: "Đặt học kỳ 1 năm 2026-2027 làm hiện tại" }).click();
  await expect(row(page, /^Học kỳ 1/)).toContainText("Hiện tại");
  await expect(row(page, /^Học kỳ 2/)).not.toContainText("Hiện tại");
  await expect(header).toContainText("Học kỳ 1");
  await shot(page, "nam-hoc");
  await page.getByRole("button", { name: "Đặt học kỳ 2 năm 2026-2027 làm hiện tại" }).click();
  await expect(row(page, /^Học kỳ 2/)).toContainText("Hiện tại");

  // Hai học kỳ không được chồng ngày.
  await page.getByRole("button", { name: "Sửa học kỳ 2 năm 2026-2027" }).click();
  const dialog = page.getByRole("dialog", { name: "Sửa học kỳ 2" });
  await dialog.getByLabel("Ngày bắt đầu").fill("2027-01-01");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog.getByText(/Hai học kỳ bị chồng ngày/)).toBeVisible();
});

test("tạo năm học, chép lớp và chương trình từ năm trước", async ({ page }) => {
  await openAsAdmin(page, "/danh-muc?tab=nam-hoc");
  await page.getByRole("button", { name: "Thêm năm học" }).click();
  const dialog = page.getByRole("dialog", { name: "Thêm năm học" });
  await dialog.getByLabel("Tên năm học").fill("2027-2028");
  await dialog.getByLabel("Ngày bắt đầu năm học").fill("2027-09-05");
  await dialog.getByLabel("Ngày kết thúc học kỳ 1").fill("2028-01-07");
  await dialog.getByLabel("Ngày bắt đầu học kỳ 2").fill("2028-01-10");
  await dialog.getByLabel("Ngày kết thúc năm học").fill("2028-05-31");
  await dialog.getByRole("button", { name: "Lưu" }).click();

  const year = page.getByRole("region", { name: "Năm học 2027-2028" });
  await expect(row(year, /^Học kỳ 1 .* 18 20/)).toBeVisible();
  await expect(row(year, /^Học kỳ 2 .* 17 20/)).toBeVisible();

  const copy = year.getByRole("button", { name: "Chép lớp và chương trình từ năm trước" });
  const confirm = page.getByRole("alertdialog");
  await copy.click();
  await confirm.getByRole("button", { name: "Chép" }).click();
  await expect(page.getByText(/Đã chép 8 lớp \(bỏ qua 0\), \d+ dòng/)).toBeVisible();
  await copy.click();
  await confirm.getByRole("button", { name: "Chép" }).click();
  await expect(page.getByText(/Đã chép 0 lớp \(bỏ qua 8\), 0 dòng/)).toBeVisible();

  await year.getByRole("button", { name: "Xóa năm học" }).click();
  await confirm.getByRole("button", { name: "Xóa" }).click();
  await expect(confirm.getByRole("alert")).toContainText("Năm học 2027-2028 đang có 8 lớp");
});

test("khung giờ và loại kiêm nhiệm được kiểm tra", async ({ page }) => {
  await openAsAdmin(page, "/danh-muc?tab=khung-gio");
  await page.getByRole("button", { name: "Thêm tiết" }).click();
  const period = page.getByRole("dialog", { name: "Thêm khung giờ" });
  await period.getByLabel("Tiết", { exact: true }).fill("6");
  await period.getByLabel("Giờ bắt đầu").fill("11:00");
  await period.getByLabel("Giờ kết thúc").fill("11:45");
  await period.getByRole("button", { name: "Lưu" }).click();
  await expect(period.getByText(/Chồng giờ với tiết 5 buổi sáng/)).toBeVisible();
  await period.getByLabel("Giờ bắt đầu").fill("12:00");
  await period.getByRole("button", { name: "Lưu" }).click();
  await expect(period.getByText("Giờ kết thúc phải sau giờ bắt đầu.")).toBeVisible();
  await shot(page, "khung-gio-loi");

  await page.goto("/danh-muc?tab=kiem-nhiem");
  await page.getByRole("button", { name: "Sửa kiêm nhiệm Chủ nhiệm lớp" }).click();
  const duty = page.getByRole("dialog", { name: "Sửa loại kiêm nhiệm" });
  await duty.getByLabel("Là chủ nhiệm (phải gắn lớp)").click();
  await duty.getByRole("button", { name: "Lưu" }).click();
  await expect(duty.getByText(/đang có \d+ lượt kiêm nhiệm nên không đổi được/)).toBeVisible();
});

test("thêm GV, gán chủ nhiệm; gán trùng lớp bị từ chối", async ({ page }) => {
  await openAsAdmin(page, "/danh-muc?tab=lop");
  await addClass(page, "6C", "P105");

  await page.goto("/nhan-su");
  await page.getByRole("button", { name: "Thêm nhân sự" }).click();
  const dialog = page.getByRole("dialog", { name: "Thêm nhân sự" });
  await dialog.getByLabel("Mã nhân sự").fill("gv99");
  await dialog.getByLabel("Họ tên").fill("Đỗ Văn Thử");
  await choose(page, dialog, "Tổ chuyên môn", "Tổ Toán - Tin");
  await dialog.getByLabel("Toán", { exact: true }).click();
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog).toHaveCount(0);

  // Tìm không dấu.
  await page.getByLabel("Tìm theo mã, họ tên...").fill("do van thu");
  await expect(row(page, /^GV99 Đỗ Văn Thử Giáo viên Tổ Toán - Tin Toán/)).toBeVisible();
  await shot(page, "nhan-su");
  await page.getByRole("link", { name: "Đỗ Văn Thử" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Đỗ Văn Thử" })).toBeVisible();

  const duties = page.getByRole("region", { name: "Kiêm nhiệm" });
  const quota = page.getByRole("region", { name: "Định mức tiết" });
  const addDuty = duties.getByRole("button", { name: "Thêm kiêm nhiệm" });

  await choose(page, duties, "Nhiệm vụ", "Chủ nhiệm lớp");
  await addDuty.click();
  await expect(duties.getByText("Nhiệm vụ chủ nhiệm cần chọn lớp.")).toBeVisible();
  await choose(page, duties, "Lớp chủ nhiệm", "6C");
  await addDuty.click();
  await expect(duties.getByText("Chủ nhiệm lớp 6C (giảm 4 tiết)")).toBeVisible();
  await expect(quota).toContainText("Định mức sau giảm trừ16 tiết");
  await expect(quota).toContainText("thiếu 16 tiết");

  await choose(page, duties, "Nhiệm vụ", "Chủ nhiệm lớp");
  await choose(page, duties, "Lớp chủ nhiệm", /^6A/);
  await addDuty.click();
  await expect(
    duties.getByText("Lớp 6A đã có GVCN là Nguyễn Thị Hồng Nhung (GV01)."),
  ).toBeVisible();

  // Quá 2 nhiệm vụ: cảnh báo nhưng vẫn lưu.
  for (const name of ["Tổ phó chuyên môn", "Phụ trách thiết bị"]) {
    await choose(page, duties, "Nhiệm vụ", name);
    await addDuty.click();
    await expect(duties.getByText(new RegExp(`^${name} \\(giảm`))).toBeVisible();
  }
  await expect(duties.getByText(/Đang giữ 3 nhiệm vụ kiêm nhiệm/)).toBeVisible();

  await quota.getByLabel("Định mức riêng (tiết/tuần)").fill("18,5");
  await quota.getByRole("button", { name: "Lưu định mức" }).click();
  await expect(quota).toContainText("Định mức sau giảm trừ10,5 tiết");
  await shot(page, "ho-so");

  // Đã có dữ liệu thì không xóa được.
  await page.getByRole("button", { name: "Xóa", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByRole("button", { name: "Xóa" }).click();
  await expect(confirm.getByRole("alert")).toContainText("Hãy ngừng hoạt động thay vì xóa.");
});

test("ngừng hoạt động GV thì tài khoản mất quyền ngay; kích hoạt lại được", async ({
  page,
  browser,
}) => {
  const context = await browser.newContext();
  const teacher = await context.newPage();
  await setOwnIp(teacher);
  await teacher.goto("/dang-nhap?tiep=%2Fdoi-mat-khau");
  const { email, password } = SEED_ACCOUNTS.dutyTeacher;
  await submitLogin(teacher, email, password);
  await expect(teacher).toHaveURL(/\/doi-mat-khau$/);

  await openAsAdmin(page, "/nhan-su");
  await page.getByRole("link", { name: "Lý Hoàng Nam" }).click();
  await page.getByRole("button", { name: "Ngừng hoạt động" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Học kỳ hiện tại đang có 8 phân công");
  await expect(confirm).toContainText(/sắp tới có [1-9]\d* ca trực/);
  await expect(confirm).toContainText("mất quyền truy cập ngay");
  await shot(page, "ngung-hoat-dong");
  await confirm.getByRole("button", { name: "Ngừng hoạt động" }).click();
  await expect(page.getByRole("button", { name: "Kích hoạt lại" })).toBeVisible();

  await teacher.reload();
  await expect(teacher.getByRole("heading", { name: "Bạn không có quyền" })).toBeVisible();

  await page.getByRole("button", { name: "Kích hoạt lại" }).click();
  await expect(page.getByRole("button", { name: "Ngừng hoạt động" })).toBeVisible();
  await teacher.goto("/doi-mat-khau");
  await expect(teacher.getByRole("heading", { name: "Đổi mật khẩu" })).toBeVisible();
  await context.close();
});

test("định mức riêng sai bước báo lỗi tiếng Việt; đổi thành bảo mẫu hỏi lại rồi xóa định mức", async ({
  page,
}) => {
  await openAsAdmin(page, "/nhan-su");
  await page.getByRole("button", { name: "Thêm nhân sự" }).click();
  const create = page.getByRole("dialog", { name: "Thêm nhân sự" });
  await create.getByLabel("Mã nhân sự").fill("GV98");
  await create.getByLabel("Họ tên").fill("Lê Thị Chuyển");
  await create.getByRole("button", { name: "Lưu" }).click();
  await expect(create).toHaveCount(0);
  await page.getByRole("link", { name: "Lê Thị Chuyển" }).click();

  const quota = page.getByRole("region", { name: "Định mức tiết" });
  const input = quota.getByLabel("Định mức riêng (tiết/tuần)");
  const save = quota.getByRole("button", { name: "Lưu định mức" });
  await input.fill("1,25");
  await save.click();
  await expect(quota.getByText("Số tiết phải là bội số của 0,5.")).toBeVisible();
  await input.fill("18");
  await save.click();
  await expect(quota).toContainText("Định mức18 tiết");
  await input.fill("");
  await save.click();
  await expect(quota).toContainText("Định mức20 tiết");
  await input.fill("18");
  await save.click();
  await expect(quota).toContainText("Định mức18 tiết");

  const overrides = () =>
    sql(
      "select o.id from staff_quota_overrides o join staff s on s.id = o.staff_id where s.code = 'GV98'",
    ).length;
  const info = page.getByRole("region", { name: "Thông tin" });
  await choose(page, info, "Loại", "Bảo mẫu");
  await info.getByRole("button", { name: "Lưu" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("sẽ xóa 1 định mức riêng");
  await confirm.getByRole("button", { name: "Hủy" }).click();
  await expect(info.getByRole("button", { name: "Lưu" })).toBeFocused();
  expect(overrides()).toBe(1);
  await info.getByRole("button", { name: "Lưu" }).click();
  await confirm.getByRole("button", { name: "Vẫn lưu" }).click();
  // Hộp xác nhận đóng là máy chủ đã trả lời.
  await expect(confirm).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Định mức tiết" })).toHaveCount(0);
  expect(overrides()).toBe(0);
});

test("chủ nhiệm lớp thứ hai phải xác nhận", async ({ page }) => {
  await openAsAdmin(page, "/danh-muc?tab=lop");
  await addClass(page, "6D", "P107");
  await page.goto("/nhan-su");
  await page.getByRole("link", { name: "Đỗ Văn Thử" }).click();
  const duties = page.getByRole("region", { name: "Kiêm nhiệm" });
  await choose(page, duties, "Nhiệm vụ", "Chủ nhiệm lớp");
  await choose(page, duties, "Lớp chủ nhiệm", "6D");
  await duties.getByRole("button", { name: "Thêm kiêm nhiệm" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("đang chủ nhiệm lớp 6C");
  await expect(confirm).toContainText("cộng dồn thành 8 tiết/tuần");
  await confirm.getByRole("button", { name: "Hủy" }).click();
  await expect(duties.getByText("Chủ nhiệm lớp 6D (giảm 4 tiết)")).toHaveCount(0);
  await duties.getByRole("button", { name: "Thêm kiêm nhiệm" }).click();
  await confirm.getByRole("button", { name: "Vẫn lưu" }).click();
  await expect(duties.getByText("Chủ nhiệm lớp 6D (giảm 4 tiết)")).toBeVisible();
  // Cảnh báo quá số nhiệm vụ chỉ hiện một lần.
  await expect(page.getByText(/quá 2 nhiệm vụ|hơn 2 nhiệm vụ/)).toHaveCount(1);
});

test("năm học không được chồng ngày", async ({ page }) => {
  await openAsAdmin(page, "/danh-muc?tab=nam-hoc");
  await page.getByRole("button", { name: "Thêm năm học" }).click();
  const create = page.getByRole("dialog", { name: "Thêm năm học" });
  await create.getByLabel("Tên năm học").fill("Chồng");
  await create.getByLabel("Ngày bắt đầu năm học").fill("2027-05-01");
  await create.getByLabel("Ngày kết thúc học kỳ 1").fill("2027-08-01");
  await create.getByLabel("Ngày bắt đầu học kỳ 2").fill("2027-08-02");
  await create.getByLabel("Ngày kết thúc năm học").fill("2027-09-01");
  await create.getByRole("button", { name: "Lưu" }).click();
  await expect(create.getByText(/Chồng ngày với năm học 2026-2027/)).toBeVisible();
  await page.keyboard.press("Escape");

  const year = page.getByRole("region", { name: "Năm học 2027-2028" });
  await year.getByRole("button", { name: "Sửa năm học" }).click();
  const edit = page.getByRole("dialog", { name: "Sửa năm học" });
  await edit.getByLabel("Ngày bắt đầu").fill("2027-05-01");
  await edit.getByRole("button", { name: "Lưu" }).click();
  await expect(edit.getByText(/Chồng ngày với năm học 2026-2027/)).toBeVisible();
});

test("sửa ngày học kỳ: chặn khi cắt mất dữ liệu, hỏi lại khi thời khóa biểu bắt đầu sớm hơn", async ({
  page,
}) => {
  await openAsAdmin(page, "/danh-muc?tab=nam-hoc");
  const open = async (number: number) => {
    await page.getByRole("button", { name: `Sửa học kỳ ${number} năm 2026-2027` }).click();
    return page.getByRole("dialog", { name: `Sửa học kỳ ${number}` });
  };

  const second = await open(2);
  await second.getByLabel("Ngày bắt đầu").fill("2027-01-18");
  await second.getByRole("button", { name: "Lưu" }).click();
  await expect(second.getByText(/những ngày bị cắt khỏi học kỳ đang có .*lượt trực/)).toBeVisible();
  await page.keyboard.press("Escape");

  const [{ id }] = sql<{ id: number }>(
    "select id from semesters where number = 1 and start_date = '2026-09-07'",
  );
  sql(
    "insert into timetable_versions (semester_id, name, effective_from, status) values (?, 'TKB thử', '2026-09-07', 'published'), (?, 'TKB muộn', '2027-01-04', 'published')",
    id,
    id,
  );
  const first = await open(1);
  await first.getByLabel("Ngày kết thúc").fill("2026-12-31");
  await first.getByRole("button", { name: "Lưu" }).click();
  await expect(first.getByText(/"TKB muộn" áp dụng từ 04\/01\/2027, sau ngày kết thúc mới/)).toBeVisible();

  await first.getByLabel("Ngày kết thúc").fill("2027-01-08");
  await first.getByLabel("Ngày bắt đầu").fill("2026-09-14");
  await first.getByRole("button", { name: "Lưu" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("7 ngày trước ngày bắt đầu mới");
  await confirm.getByRole("button", { name: "Hủy" }).click();
  expect(sql("select start_date from semesters where id = ?", id)).toEqual([
    { start_date: "2026-09-07" },
  ]);
  await first.getByRole("button", { name: "Lưu" }).click();
  await confirm.getByRole("button", { name: "Vẫn lưu" }).click();
  await expect(first).toHaveCount(0);
  await expect(row(page, /^Học kỳ 1 14\/09\/2026/)).toBeVisible();
});

test("lớp đã có dữ liệu không đổi được khối hay năm học", async ({ page }) => {
  await openAsAdmin(page, "/danh-muc?tab=lop");
  await page.getByRole("button", { name: "Sửa lớp 6A" }).click();
  const dialog = page.getByRole("dialog", { name: "Sửa lớp" });
  await choose(page, dialog, "Khối", "Khối 7");
  const requested = page.waitForRequest((item) => "next-action" in item.headers());
  await dialog.getByRole("button", { name: "Lưu" }).click();
  const request = await requested;
  const reason = /Lớp 6A đang có \d+ phân công, 10 học sinh nên không đổi được khối/;
  await expect(page.getByText(reason)).toBeVisible();

  // Giao diện không đổi năm học, nên gửi thẳng Server Action.
  // Năm trống, để không vướng kiểm tra trùng tên lớp.
  sql("insert into school_years (name, start_date, end_date) values ('2030-2031', '2030-09-05', '2031-05-31')");
  const [{ id }] = sql<{ id: number }>("select id from school_years where name = '2030-2031'");
  const data = request
    .postData()!
    .replace('"grade":7', '"grade":6')
    .replace(/"schoolYearId":\d+/, `"schoolYearId":${id}`);
  const replay = await page.request.post(request.url(), {
    headers: {
      "next-action": request.headers()["next-action"],
      "content-type": request.headers()["content-type"],
      accept: "text/x-component",
      origin: new URL(request.url()).origin,
    },
    data,
  });
  expect(await replay.text()).toContain("không đổi được khối hoặc năm học");
});

test("sửa hoặc gỡ mục không còn tồn tại thì báo lỗi", async ({ page }) => {
  const gone = "Mục này không còn tồn tại. Hãy tải lại trang.";
  sql("insert into departments (name) values ('Tổ tạm')");
  sql(
    "insert into subjects (code, name, short_name, color) values ('TAM', 'Môn tạm', 'Tạm', '#000000')",
  );

  for (const [tab, button, title, table] of [
    ["to", "Sửa tổ Tổ tạm", "Sửa tổ", "departments where name = 'Tổ tạm'"],
    ["mon", "Sửa môn Môn tạm", "Sửa môn", "subjects where code = 'TAM'"],
    ["lop", "Sửa lớp 6C", "Sửa lớp", "classes where name = '6C'"],
  ]) {
    await openAsAdmin(page, `/danh-muc?tab=${tab}`);
    await page.getByRole("button", { name: button }).click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog).toBeVisible();
    // Lớp đang có chủ nhiệm nên gỡ trước khi xóa thẳng.
    if (tab === "lop") {
      sql("delete from staff_duties where class_id in (select id from classes where name = '6C')");
    }
    sql(`delete from ${table}`);
    await dialog.getByRole("button", { name: "Lưu" }).click();
    await expect(dialog.getByText(gone)).toBeVisible();
  }

  await page.goto("/nhan-su");
  await page.getByRole("link", { name: "Đỗ Văn Thử" }).click();
  const button = page.getByRole("button", { name: "Gỡ Chủ nhiệm lớp 6D" });
  await expect(button).toBeVisible();
  sql("delete from staff_duties where class_id in (select id from classes where name = '6D')");
  await button.click();
  await expect(page.getByText("Kiêm nhiệm này không còn tồn tại.")).toBeVisible();
});

test("đóng hộp thoại trả tiêu điểm về nút đã mở", async ({ page }) => {
  await openAsAdmin(page, "/danh-muc?tab=lop");
  const add = page.getByRole("button", { name: "Thêm lớp" });
  await add.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();

  const edit = page.getByRole("button", { name: "Sửa lớp 6A" });
  await edit.click();
  await page.getByRole("dialog").getByRole("button", { name: "Đóng" }).click();
  await expect(edit).toBeFocused();

  const remove = page.getByRole("button", { name: "Xóa lớp 6A" });
  await remove.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Hủy" }).click();
  await expect(remove).toBeFocused();
});

test("bảng nhân sự vừa khung 1280px; hộp ngừng hoạt động nêu lớp chủ nhiệm", async ({ page }) => {
  await openAsAdmin(page, "/nhan-su");
  await choose(page, page, "Lọc theo trạng thái", "Mọi trạng thái");
  const overflow = await page
    .locator("[data-slot=table-container]")
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, "nhan-su-day-du");

  await page.getByRole("link", { name: "Nguyễn Thị Hồng Nhung" }).click();
  const deactivate = page.getByRole("button", { name: "Ngừng hoạt động" });
  await deactivate.click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Đang chủ nhiệm lớp 6A");
  await confirm.getByRole("button", { name: "Hủy" }).click();
  await expect(deactivate).toBeFocused();
});

test("ngày nghỉ: thêm, sửa, xóa; chồng ngày, ngoài năm học, đã trực và đổi năm học bị từ chối", async ({
  page,
}) => {
  await openAsAdmin(page, "/danh-muc?tab=ngay-nghi");
  await expect(row(page, /^Tết Nguyên đán/)).toContainText("14");

  const add = page.getByRole("button", { name: "Thêm ngày nghỉ" });
  const dialog = page.getByRole("dialog");
  const fill = async (name: string, from: string, to: string) => {
    await dialog.getByLabel("Tên ngày nghỉ").fill(name);
    await dialog.getByLabel("Từ ngày").fill(from);
    await dialog.getByLabel("Đến ngày").fill(to);
    await dialog.getByRole("button", { name: "Lưu" }).click();
  };
  const saved = (name: string) => sql("SELECT 1 FROM school_holidays WHERE name = ?", name).length;

  await add.click();
  await fill("Thử", "2027-02-10", "2027-02-20");
  await expect(dialog).toContainText("Chồng với ngày nghỉ Tết Nguyên đán");
  await fill("Thử", "2027-05-31", "2027-06-02");
  await expect(dialog).toContainText("Ngày nghỉ phải nằm trong năm học");
  await fill("Thử", "2027-03-05", "2027-03-04");
  await expect(dialog).toContainText("Đến ngày phải từ Từ ngày trở đi.");

  const duties = sql<{ id: number; status: string; rate: number | null }>(
    "SELECT id, status, rate_vnd_snapshot AS rate FROM boarding_duties WHERE date = '2027-01-11'",
  );
  // Lượt đã trực bắt buộc có đơn giá chốt.
  sql("UPDATE boarding_duties SET status = 'done', rate_vnd_snapshot = 50000 WHERE date = '2027-01-11'");
  await fill("Thử", "2027-01-11", "2027-01-11");
  await expect(dialog).toContainText("đã có lượt trực xác nhận vào ngày 11/01/2027");
  for (const { id, status, rate } of duties) {
    sql("UPDATE boarding_duties SET status = ?, rate_vnd_snapshot = ? WHERE id = ?", status, rate, id);
  }
  expect(saved("Thử")).toBe(0);

  // Ngoài học kỳ nhưng trong năm học.
  await fill("Nghỉ cuối năm", "2027-05-28", "2027-05-28");
  await expect(dialog).toHaveCount(0);

  // Sửa: phần ngày mới phủ thêm có lượt trực dự kiến thì hỏi lại.
  await page.getByRole("button", { name: "Sửa ngày nghỉ Nghỉ cuối năm" }).click();
  await dialog.getByLabel("Tên ngày nghỉ").fill("Nghỉ đột xuất");
  await dialog.getByLabel("Từ ngày").fill("2027-01-15");
  await dialog.getByLabel("Đến ngày").fill("2027-01-15");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("8 lượt trực dự kiến");
  await question.getByRole("button", { name: "Vẫn lưu" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row(page, /^Nghỉ đột xuất/)).toContainText("15/01/2027");
  await shot(page, "ngay-nghi");

  // Dời đi thì những ngày cũ được tính trở lại, cũng phải hỏi.
  await page.getByRole("button", { name: "Sửa ngày nghỉ Nghỉ đột xuất" }).click();
  await dialog.getByLabel("Từ ngày").fill("2027-05-28");
  await dialog.getByLabel("Đến ngày").fill("2027-05-28");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(question).toContainText("tính trở lại");
  await question.getByRole("button", { name: "Vẫn lưu" }).click();
  await expect(dialog).toHaveCount(0);

  await page.goto("/danh-muc?tab=nam-hoc");
  await page
    .getByRole("region", { name: "Năm học 2026-2027" })
    .getByRole("button", { name: "Sửa năm học" })
    .click();
  await dialog.getByLabel("Ngày kết thúc").fill("2027-05-25");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog).toContainText("ngày nghỉ Nghỉ đột xuất");
  await page.keyboard.press("Escape");

  await page.goto("/danh-muc?tab=ngay-nghi");
  await page.getByRole("button", { name: "Xóa ngày nghỉ Nghỉ đột xuất" }).click();
  await question.getByRole("button", { name: "Xóa" }).click();
  await expect(question).toHaveCount(0);
  await expect(row(page, /^Nghỉ đột xuất/)).toHaveCount(0);
  expect(saved("Nghỉ đột xuất")).toBe(0);
});
