import Database from "better-sqlite3";
import { expect, test, type Page, type Request } from "@playwright/test";
import { loginAs } from "./helpers/auth";
import { resetData } from "./helpers/data";

test.describe.configure({ mode: "serial" });
test.beforeAll(resetData);

// Tuần mẫu: 11-15/01/2027, hôm nay là thứ Tư 13/01. Thứ Bảy 16/01 chưa có ai trực.
const WEEK = "/ban-tru/truc?tuan=2027-01-11";
const MEAL = "Trực ăn trưa";
const SLEEP = "Trực ngủ trưa";
const MEAL_ROOM = "Phòng ăn 1";
const DAYS = {
  mon: "Thứ Hai 11/01/2027",
  tue: "Thứ Ba 12/01/2027",
  thu: "Thứ Năm 14/01/2027",
  sat: "Thứ Bảy 16/01/2027",
};

function query<T>(sql: string, ...params: unknown[]): T[] {
  const db = new Database(process.env.DATABASE_PATH!);
  try {
    const statement = db.prepare(sql);
    if (statement.reader) return statement.all(...params) as T[];
    statement.run(...params);
    return [];
  } finally {
    db.close();
  }
}

const idOf = (table: string, column: string, value: string) =>
  query<{ id: number }>(`SELECT id FROM ${table} WHERE ${column} = ?`, value)[0].id;
const dutyCount = (date: string) =>
  query<{ n: number }>("SELECT count(*) AS n FROM boarding_duties WHERE date = ?", date)[0].n;

const cell = (page: Page, shift: string, room: string, day: string) =>
  page.getByRole("group", { name: `${shift}, ${room}, ${day}`, exact: true });

async function openAdd(page: Page, shift: string, room: string, day: string) {
  await page.getByRole("button", { name: `Thêm người: ${shift}, ${room}, ${day}` }).click();
  const dialog = page.getByRole("dialog", { name: "Thêm người trực" });
  await expect(dialog.getByRole("listitem").first()).toBeVisible();
  return dialog;
}

const isAction = (request: Request) => "next-action" in request.headers();

/** Bấm nút rồi giữ lại yêu cầu Server Action vừa gửi để gọi lại với dữ liệu khác. */
async function capture(page: Page, marker: string, click: () => Promise<void>) {
  const wait = page.waitForRequest(
    (request) => isAction(request) && (request.postData() ?? "").includes(marker),
  );
  await click();
  return wait;
}

async function replay(page: Page, request: Request, body: unknown) {
  const response = await page.request.post(request.url(), {
    headers: {
      "next-action": request.headers()["next-action"],
      "content-type": request.headers()["content-type"],
      accept: "text/x-component",
      origin: new URL(request.url()).origin,
    },
    data: JSON.stringify([body]),
  });
  return response.text();
}

// Test hỏng giữa chừng cũng không để lại ngày nghỉ cho các spec chạy sau.
test.afterEach(() => {
  query("DELETE FROM school_holidays WHERE name IN ('Nghỉ bão', 'Nghỉ thử')");
});

let addRequest: Request;
let statusRequest: Request;

test("thêm và bỏ người trực, tìm không dấu, ô trống được làm nổi", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto(WEEK);
  const target = cell(page, MEAL, MEAL_ROOM, DAYS.sat);
  await expect(target).toContainText("Chưa có người");

  let dialog = await openAdd(page, MEAL, MEAL_ROOM, DAYS.sat);
  await dialog.getByLabel("Tìm người trực").fill("tran thi hien");
  await expect(dialog.getByRole("listitem")).toHaveCount(1);
  addRequest = await capture(page, "staffId", () =>
    dialog.getByRole("button", { name: /Trần Thị Hiền/ }).click(),
  );
  await expect(target).toContainText("Trần Thị Hiền");
  await expect(target).not.toContainText("Chưa có người");

  dialog = await openAdd(page, MEAL, MEAL_ROOM, DAYS.sat);
  await expect(dialog.getByRole("button", { name: /Trần Thị Hiền/ })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: /Trần Thị Hiền/ })).toContainText("đã có trong ca");
  await dialog.getByRole("button", { name: /Lê Thị Sáu/ }).click();
  await expect(target.getByRole("button", { name: /Lê Thị Sáu|Trần Thị Hiền/ })).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath("truc.png"), fullPage: true });

  for (const name of ["Trần Thị Hiền", "Lê Thị Sáu"]) {
    await target.getByRole("button", { name }).click();
    await page.getByRole("menuitem", { name: "Bỏ khỏi ca" }).click();
    await expect(target).not.toContainText(name);
  }
  expect(dutyCount("2027-01-16")).toBe(0);

  await page.getByRole("link", { name: "Tuần sau" }).click();
  await expect(page).toHaveURL(/tuan=2027-01-18/);
  await page.getByRole("link", { name: "Tuần này" }).click();
  await expect(page).toHaveURL(/tuan=2027-01-13/);
});

test("người có tiết trùng giờ không chọn được, gọi thẳng action cũng bị từ chối", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto(WEEK);
  const dialog = await openAdd(page, MEAL, MEAL_ROOM, DAYS.thu);
  const busy = dialog.locator("button[data-staff-id]").filter({ hasText: "đang dạy" }).first();
  await expect(busy).toBeDisabled();
  const staffId = Number(await busy.getAttribute("data-staff-id"));
  await page.screenshot({ path: test.info().outputPath("them-nguoi.png") });

  const before = dutyCount("2027-01-14");
  const shiftId = idOf("boarding_shifts", "name", MEAL);
  const locationId = idOf("boarding_locations", "name", MEAL_ROOM);
  const text = await replay(page, addRequest, { date: "2027-01-14", shiftId, locationId, staffId });
  expect(text).toContain("đang dạy");
  expect(dutyCount("2027-01-14")).toBe(before);
});

test("ca ăn không gán được vào phòng ngủ, người nghỉ hoặc đã ngừng bị từ chối", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto(WEEK);
  await expect(cell(page, MEAL, "Phòng ngủ 1 (nam khối 6-7)", DAYS.sat)).toHaveCount(0);

  const shiftId = idOf("boarding_shifts", "name", MEAL);
  const staffId = idOf("staff", "code", "BM02");
  const sleepRoom = idOf("boarding_locations", "name", "Phòng ngủ 1 (nam khối 6-7)");
  const base = { date: "2027-01-16", shiftId, staffId };
  expect(await replay(page, addRequest, { ...base, locationId: sleepRoom })).toContain(
    "không cùng loại",
  );

  const mealRoom = idOf("boarding_locations", "name", MEAL_ROOM);
  query("UPDATE staff SET active = 0 WHERE id = ?", staffId);
  expect(await replay(page, addRequest, { ...base, locationId: mealRoom })).toContain(
    "đã ngừng hoạt động",
  );
  query("UPDATE staff SET active = 1 WHERE id = ?", staffId);
  expect(dutyCount("2027-01-16")).toBe(0);
});

test("xác nhận trực, đổi đơn giá thì tiền cũ không đổi, tổng tháng đúng", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto(WEEK);

  // Ngày tương lai không xác nhận "đã trực" được.
  await page.getByRole("button", { name: "Xác nhận ngày 14/01/2027" }).click();
  await expect(page.getByRole("menuitem", { name: "Đã trực cả ngày" })).toBeDisabled();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Xác nhận ngày 11/01/2027" }).click();
  await page.getByRole("menuitem", { name: "Đã trực cả ngày" }).click();
  statusRequest = await capture(page, "2027-01-11", () =>
    page.getByRole("button", { name: "Xác nhận", exact: true }).click(),
  );
  await expect(cell(page, MEAL, MEAL_ROOM, DAYS.mon)).toContainText("Đã trực");
  expect(await replay(page, statusRequest, { date: "2027-01-14", status: "done", expected: [] })).toContain(
    "chưa tới",
  );

  // 4 lượt ăn x 50.000 + 4 lượt ngủ x 80.000.
  await page.goto("/ban-tru/cong-truc");
  const total = page.getByRole("row", { name: /Tổng cộng/ });
  await expect(total).toContainText("520.000 đ");
  await expect(total).toContainText("8");
  await expect(page.getByText("Còn 8 lượt đã qua ngày mà chưa xác nhận")).toBeVisible();

  await page.goto("/ban-tru/cau-hinh");
  await expect(page.getByText("Lượt đã xác nhận giữ nguyên")).toBeVisible();
  await page.getByRole("button", { name: `Sửa ${MEAL}` }).click();
  await page.getByLabel("Đơn giá (đồng)").fill("70000");
  await page.getByRole("button", { name: "Lưu" }).click();
  await expect(page.getByRole("row", { name: new RegExp(MEAL) })).toContainText("70.000 đ");
  await page.screenshot({ path: test.info().outputPath("cau-hinh.png"), fullPage: true });

  await page.goto("/ban-tru/cong-truc?thang=2027-01");
  await expect(total).toContainText("520.000 đ");

  // Xác nhận lại cả ngày đã xác nhận không lấy giá mới.
  const monday = query<{ id: number; status: string }>(
    "SELECT id, status FROM boarding_duties WHERE date = '2027-01-11'",
  );
  await replay(page, statusRequest, { date: "2027-01-11", status: "done", expected: monday });
  await page.reload();
  await expect(total).toContainText("520.000 đ");

  await page.goto(WEEK);
  const tuesday = cell(page, MEAL, MEAL_ROOM, DAYS.tue);
  await tuesday.getByRole("button", { name: "Nguyễn Thị Lụa" }).click();
  await page.getByRole("menuitem", { name: "Đã trực" }).click();
  await expect(tuesday).toContainText("Đã trực");
  const sleeping = cell(page, SLEEP, "Phòng ngủ 1 (nam khối 6-7)", DAYS.tue);
  await sleeping.getByRole("button", { name: "Lê Thị Sáu" }).click();
  await page.getByRole("menuitem", { name: "Vắng" }).click();
  await expect(sleeping).toContainText("Vắng");
  // Lượt đã trực không xóa thẳng được.
  await tuesday.getByRole("button", { name: /Nguyễn Thị Lụa/ }).click();
  await expect(page.getByRole("menuitem", { name: /Bỏ khỏi ca/ })).toBeDisabled();
  await page.keyboard.press("Escape");

  await page.goto("/ban-tru/cong-truc?thang=2027-01");
  await expect(total).toContainText("590.000 đ");
  await expect(total).toContainText("9");
  await expect(page.getByRole("link", { name: "Xuất Excel" })).toHaveAttribute(
    "href",
    "/api/export/cong-truc?month=2027-01",
  );
  await page.screenshot({ path: test.info().outputPath("cong-truc.png"), fullPage: true });
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("navigation", { name: "Menu quản trị" })).toBeHidden();
  await page.screenshot({ path: test.info().outputPath("cong-truc-in.png") });
  await page.emulateMedia({ media: "screen" });

  // Bỏ xác nhận thì xóa đơn giá đã chốt.
  await page.goto(WEEK);
  await tuesday.getByRole("button", { name: /Nguyễn Thị Lụa/ }).click();
  await page.getByRole("menuitem", { name: "Bỏ xác nhận", exact: true }).click();
  const warning = page.getByRole("alertdialog");
  await expect(warning).toContainText("70.000 đ");
  await expect(warning).toContainText("sẽ bị xóa");
  await page.keyboard.press("Escape");
  await expect(warning).toBeHidden();
  await expect(tuesday.getByRole("button", { name: /Nguyễn Thị Lụa/ })).toBeFocused();
  await expect(tuesday).toContainText("Đã trực");

  await tuesday.getByRole("button", { name: /Nguyễn Thị Lụa/ }).click();
  await page.getByRole("menuitem", { name: "Bỏ xác nhận", exact: true }).click();
  await warning.getByRole("button", { name: "Xác nhận" }).click();
  await expect(tuesday).not.toContainText("Đã trực");
  expect(
    query<{ n: number }>(
      "SELECT count(*) AS n FROM boarding_duties WHERE date = '2027-01-12' AND rate_vnd_snapshot IS NOT NULL",
    )[0].n,
  ).toBe(0);
});

test("chép tuần trước: xem trước, bỏ qua lượt xung đột kèm lý do", async ({ page }) => {
  query(
    "INSERT INTO leaves (staff_id, from_date, to_date) VALUES (?, '2027-01-18', '2027-01-18')",
    idOf("staff", "code", "BM01"),
  );
  await loginAs(page, "admin");
  await page.goto("/ban-tru/truc?tuan=2027-01-18");
  await page.getByRole("button", { name: "Chép tuần trước" }).click();
  const dialog = page.getByRole("dialog", { name: "Chép tuần trước" });
  await expect(dialog).toContainText("Sẽ tạo 39 lượt, bỏ qua 1 lượt.");
  await expect(dialog).toContainText("kiểm tra lại những người vắng");
  const skipped = dialog.getByRole("list", { name: "Lượt bị bỏ qua" });
  await expect(skipped).toContainText("Nguyễn Thị Lụa");
  await expect(skipped).toContainText("đang nghỉ phép");
  await page.screenshot({ path: test.info().outputPath("chep-tuan.png") });
  expect(dutyCount("2027-01-19")).toBe(0);

  await dialog.getByRole("button", { name: "Chép lịch" }).click();
  await expect(dialog).toBeHidden();
  await expect(cell(page, MEAL, MEAL_ROOM, "Thứ Ba 19/01/2027")).toContainText("Nguyễn Thị Lụa");
  expect(
    query<{ n: number }>(
      "SELECT count(*) AS n FROM boarding_duties WHERE date BETWEEN '2027-01-18' AND '2027-01-24' AND status = 'planned' AND rate_vnd_snapshot IS NULL",
    )[0].n,
  ).toBe(39);

  await page.getByRole("button", { name: "Chép tuần trước" }).click();
  await expect(dialog).toContainText("Sẽ tạo 0 lượt, bỏ qua 40 lượt.");
  await expect(dialog.getByRole("button", { name: "Chép lịch" })).toBeDisabled();
});

test("cấu hình: thêm, sửa, xóa; mục đang dùng bị từ chối kèm lý do", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto("/ban-tru/cau-hinh");

  await page.getByRole("button", { name: "Thêm phòng" }).click();
  await page.getByLabel("Tên phòng").fill("Phòng ăn 3");
  await page.getByLabel("Sức chứa").fill("30");
  await page.getByRole("button", { name: "Lưu" }).click();
  await expect(page.getByRole("row", { name: /Phòng ăn 3/ })).toContainText("30");

  await page.getByRole("button", { name: "Thêm loại ca" }).click();
  await page.getByLabel("Tên ca").fill("Trực chiều");
  await page.getByLabel("Giờ bắt đầu").fill("16:00");
  await page.getByLabel("Giờ kết thúc").fill("15:00");
  await page.getByLabel("Đơn giá (đồng)").fill("1250000");
  await page.getByRole("button", { name: "Lưu" }).click();
  await expect(page.getByText("Giờ kết thúc phải sau giờ bắt đầu.")).toBeVisible();
  await page.getByLabel("Giờ kết thúc").fill("17:00");
  await page.getByRole("button", { name: "Lưu" }).click();
  await expect(page.getByRole("row", { name: /Trực chiều/ })).toContainText("1.250.000 đ");

  for (const name of [MEAL, MEAL_ROOM]) {
    await page.getByRole("button", { name: `Sửa ${name}`, exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox", { name: "Loại" }).click();
    await page.getByRole("option", { name: "Ngủ" }).click();
    await dialog.getByRole("button", { name: "Lưu" }).click();
    await expect(dialog).toContainText("không đổi loại được");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await page.getByRole("button", { name: `Xóa ${name}`, exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Xóa" }).click();
    await expect(page.getByText(/Không xóa được:/).first()).toBeVisible();
    await page.getByRole("alertdialog").getByRole("button", { name: "Hủy" }).click();
  }

  for (const name of ["Phòng ăn 3", "Trực chiều"]) {
    await page.getByRole("button", { name: `Xóa ${name}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Xóa" }).click();
    await expect(page.getByRole("row", { name: new RegExp(name) })).toHaveCount(0);
  }
});

const STALE = "Lượt này vừa được người khác cập nhật, hãy xem lại";

test("trang cũ không ghi đè lượt người khác vừa cập nhật", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto(WEEK);
  const target = cell(page, MEAL, MEAL_ROOM, DAYS.tue);
  const chip = target.getByRole("button", { name: /Nguyễn Thị Lụa/ });
  const where = "date = '2027-01-12' AND staff_id = ? AND shift_id = ?";
  const keys = [idOf("staff", "code", "BM01"), idOf("boarding_shifts", "name", MEAL)];
  const set = (status: string, rate: number | null) =>
    query(`UPDATE boarding_duties SET status = ?, rate_vnd_snapshot = ? WHERE ${where}`, status, rate, ...keys);
  const current = () =>
    query<{ status: string }>(`SELECT status FROM boarding_duties WHERE ${where}`, ...keys)[0]?.status;

  for (const item of ["Vắng", "Bỏ khỏi ca"]) {
    set("planned", null);
    await page.reload();
    await chip.click();
    set("done", 50_000);
    await page.getByRole("menuitem", { name: item }).click();
    await expect(page.getByText(STALE).first()).toBeVisible();
    await expect(target).toContainText("Đã trực");
    expect(current()).toBe("done");
  }

  set("planned", null);
  await page.reload();
  await page.getByRole("button", { name: "Xác nhận ngày 12/01/2027" }).click();
  await page.getByRole("menuitem", { name: "Vắng cả ngày" }).click();
  set("done", 50_000);
  await page.getByRole("alertdialog").getByRole("button", { name: "Xác nhận" }).click();
  await expect(page.getByText(STALE).first()).toBeVisible();
  await expect(target).toContainText("Đã trực");
  expect(current()).toBe("done");
});

test("khôi phục lượt vắng phải xét nghỉ phép và tiết dạy", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto(WEEK);
  const target = cell(page, MEAL, MEAL_ROOM, DAYS.thu);
  const chip = target.getByRole("button", { name: /Nguyễn Thị Lụa/ });
  await chip.click();
  await page.getByRole("menuitem", { name: "Vắng" }).click();
  await expect(chip).toContainText("Vắng");
  query(
    "INSERT INTO leaves (staff_id, from_date, to_date) VALUES (?, '2027-01-14', '2027-01-14')",
    idOf("staff", "code", "BM01"),
  );
  await chip.click();
  await page.getByRole("menuitem", { name: "Bỏ xác nhận", exact: true }).click();
  await expect(page.getByText(/đang nghỉ phép/).first()).toBeVisible();
  await expect(chip).toContainText("Vắng");

  // Người đang có tiết trùng giờ ca: chèn thẳng một lượt vắng rồi thử khôi phục.
  const dialog = await openAdd(page, MEAL, MEAL_ROOM, DAYS.thu);
  const busy = dialog.locator("button[data-staff-id]").filter({ hasText: "đang dạy" }).first();
  const staffId = Number(await busy.getAttribute("data-staff-id"));
  await page.keyboard.press("Escape");
  query(
    "INSERT INTO boarding_duties (date, shift_id, location_id, staff_id, status) VALUES ('2027-01-14', ?, ?, ?, 'absent')",
    idOf("boarding_shifts", "name", MEAL),
    idOf("boarding_locations", "name", MEAL_ROOM),
    staffId,
  );
  const [{ full_name: name }] = query<{ full_name: string }>(
    "SELECT full_name FROM staff WHERE id = ?",
    staffId,
  );
  await page.reload();
  await target.getByRole("button", { name }).click();
  await page.getByRole("menuitem", { name: "Bỏ xác nhận", exact: true }).click();
  await expect(page.getByText(/đang dạy/).first()).toBeVisible();
  await expect(target.getByRole("button", { name })).toContainText("Vắng");
});

test("đóng hộp thoại bằng Esc trả tiêu điểm về nơi đã mở", async ({ page }) => {
  await loginAs(page, "admin");
  const escape = async (role: "dialog" | "alertdialog") => {
    await expect(page.getByRole(role)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole(role)).toBeHidden();
  };
  await page.goto(WEEK);
  for (const name of [`Thêm người: ${MEAL}, ${MEAL_ROOM}, ${DAYS.sat}`, "Chép tuần trước"]) {
    const button = page.getByRole("button", { name });
    await button.click();
    await escape("dialog");
    await expect(button).toBeFocused();
  }
  const day = page.getByRole("button", { name: "Xác nhận ngày 12/01/2027" });
  await day.click();
  await page.getByRole("menuitem", { name: "Vắng cả ngày" }).click();
  await escape("alertdialog");
  await expect(day).toBeFocused();

  await page.goto("/ban-tru/cau-hinh");
  for (const [name, role] of [
    ["Thêm phòng", "dialog"],
    [`Sửa ${MEAL}`, "dialog"],
    [`Xóa ${MEAL}`, "alertdialog"],
  ] as const) {
    const button = page.getByRole("button", { name, exact: true });
    await button.click();
    await escape(role);
    await expect(button).toBeFocused();
  }
});

test("tháng, tuần ngoài năm 2000-2100 về hiện tại", async ({ page }) => {
  await loginAs(page, "admin");
  for (const value of ["9999-12", "1999-12"]) {
    await page.goto(`/ban-tru/cong-truc?thang=${value}`);
    await expect(page.getByRole("heading", { name: "Công trực tháng 01/2027" })).toBeVisible();
  }
  for (const value of ["9999-12-31", "0001-01-01"]) {
    await page.goto(`/ban-tru/truc?tuan=${value}`);
    await expect(page.getByText("Tuần từ 11/01/2027")).toBeVisible();
  }
});

test("GV bị chặn ở cả ba trang và ở action", async ({ page }) => {
  await loginAs(page, "dutyTeacher");
  for (const path of ["/ban-tru/truc", "/ban-tru/cong-truc", "/ban-tru/cau-hinh"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Bạn không có quyền" })).toBeVisible();
  }
  const before = dutyCount("2027-01-16");
  const text = await replay(page, addRequest, {
    date: "2027-01-16",
    shiftId: idOf("boarding_shifts", "name", MEAL),
    locationId: idOf("boarding_locations", "name", MEAL_ROOM),
    staffId: idOf("staff", "code", "BM02"),
  });
  expect(text).toContain("Chức năng này chỉ dành cho Ban giám hiệu.");
  expect(dutyCount("2027-01-16")).toBe(before);
});

test("ngày nghỉ: hiện tên trên lịch, không xếp và không xác nhận được, chép tuần bỏ qua", async ({
  page,
}) => {
  const duty = () =>
    query<{ id: number; full_name: string }>(
      `SELECT d.id, s.full_name FROM boarding_duties d JOIN staff s ON s.id = d.staff_id
         JOIN boarding_shifts h ON h.id = d.shift_id JOIN boarding_locations l ON l.id = d.location_id
        WHERE d.date = '2027-01-12' AND h.name = ? AND l.name = ? ORDER BY d.id`,
      MEAL,
      MEAL_ROOM,
    )[0];
  query(
    "UPDATE boarding_duties SET status = 'planned', rate_vnd_snapshot = NULL WHERE date = '2027-01-12'",
  );
  query("DELETE FROM boarding_duties WHERE date BETWEEN '2027-01-18' AND '2027-01-24'");

  await loginAs(page, "admin");
  await page.goto(WEEK);
  const target = duty();
  // Lấy yêu cầu xác nhận một lượt khi còn là ngày thường.
  await cell(page, MEAL, MEAL_ROOM, DAYS.tue).getByRole("button", { name: target.full_name }).click();
  const single = await capture(page, "dutyId", () =>
    page.getByRole("menuitem", { name: "Đã trực", exact: true }).click(),
  );
  await expect(cell(page, MEAL, MEAL_ROOM, DAYS.tue)).toContainText("Đã trực");
  query(
    "UPDATE boarding_duties SET status = 'planned', rate_vnd_snapshot = NULL WHERE id = ?",
    target.id,
  );

  const unconfirmed = async () => {
    await page.goto("/ban-tru/cong-truc?thang=2027-01");
    await expect(page.getByRole("row", { name: /Tổng cộng/ })).toBeVisible();
    // Không còn lượt nào thì không có dòng cảnh báo.
    const [text] = await page.getByText(/Còn \d+ lượt đã qua ngày/).allInnerTexts();
    return Number(/\d+/.exec(text ?? "0")![0]);
  };
  const before = await unconfirmed();
  const onDay = dutyCount("2027-01-12");

  query(
    `INSERT INTO school_holidays (school_year_id, name, from_date, to_date)
       SELECT id, 'Nghỉ bão', '2027-01-12', '2027-01-12' FROM school_years WHERE start_date = '2026-09-05'
     UNION ALL
       SELECT id, 'Nghỉ thử', '2027-01-19', '2027-01-19' FROM school_years WHERE start_date = '2026-09-05'`,
  );
  expect(await unconfirmed()).toBe(before - onDay);

  await page.goto(WEEK);
  await expect(page.getByRole("columnheader", { name: /12\/01/ })).toContainText("Nghỉ: Nghỉ bão");
  const closed = cell(page, MEAL, MEAL_ROOM, DAYS.tue);
  await expect(closed).toContainText("Trường nghỉ");
  await expect(closed).toContainText(target.full_name);
  await expect(page.getByRole("button", { name: /Thêm người: .*12\/01\/2027/ })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("truc-ngay-nghi.png"), fullPage: true });

  await page.getByRole("button", { name: "Xác nhận ngày 12/01/2027" }).click();
  await expect(page.getByRole("menuitem", { name: "Đã trực cả ngày" })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Vắng cả ngày" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await closed.getByRole("button", { name: target.full_name }).click();
  await expect(page.getByRole("menuitem", { name: "Đã trực (trường nghỉ)" })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Vắng (trường nghỉ)" })).toBeDisabled();
  await page.keyboard.press("Escape");

  // Gọi thẳng cả hai action đều bị từ chối, cả đã trực lẫn vắng.
  const refused = "Ngày 12/01/2027 trường nghỉ (Nghỉ bão) nên không xác nhận đã trực hay vắng được.";
  const statuses = () =>
    query<{ id: number; status: string }>(
      "SELECT id, status FROM boarding_duties WHERE date = '2027-01-12' ORDER BY id",
    );
  const unchanged = statuses();
  for (const status of ["done", "absent"]) {
    expect(
      await replay(page, single, { dutyId: target.id, status, expected: "planned" }),
    ).toContain(refused);
    expect(
      await replay(page, statusRequest, { date: "2027-01-12", status, expected: unchanged }),
    ).toContain(refused);
    expect(statuses()).toEqual(unchanged);
  }

  // Lượt đã xếp trước đó vẫn gỡ được.
  await closed.getByRole("button", { name: target.full_name }).click();
  await page.getByRole("menuitem", { name: "Bỏ khỏi ca" }).click();
  await expect(closed).not.toContainText(target.full_name);
  expect(dutyCount("2027-01-12")).toBe(onDay - 1);

  await page.goto("/ban-tru/truc?tuan=2027-01-18");
  await page.getByRole("button", { name: "Chép tuần trước" }).click();
  const dialog = page.getByRole("dialog", { name: "Chép tuần trước" });
  await expect(dialog.getByRole("list", { name: "Lượt bị bỏ qua" })).toContainText(
    "Ngày 19/01/2027 trường nghỉ (Nghỉ thử)",
  );
  await dialog.getByRole("button", { name: "Chép lịch" }).click();
  await expect(dialog).toBeHidden();
  expect(dutyCount("2027-01-19")).toBe(0);
});
