import Database from "better-sqlite3";
import ExcelJS from "exceljs";
import { expect, test, type Page, type Request } from "@playwright/test";
import { loginAs } from "./helpers/auth";
import { resetData } from "./helpers/data";

test.describe.configure({ mode: "serial" });
test.beforeAll(resetData);

// Hôm nay là thứ Tư 13/01/2027. GV trực (GV12) trực ngủ phòng 3 hôm nay; GV chủ nhiệm lớp 6A.
const TODAY = "2027-01-13";
const DUTY_ROOM = "Phòng ngủ 3 (nam khối 8-9)";
const PHONE = /0900000\d{3}/;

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

const attendance = (studentId: number, date = TODAY) =>
  query<{ id: number; status: string }>(
    "SELECT id, status FROM boarding_attendance WHERE student_id = ? AND date = ?",
    studentId,
    date,
  )[0];
const count = (table: string) => query<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)[0].n;
const studentId = (code: string) =>
  query<{ id: number }>("SELECT id FROM students WHERE code = ?", code)[0]?.id;
const dutyRoomStudents = () =>
  query<{ id: number; full_name: string }>(
    `SELECT s.id, s.full_name FROM students s
       JOIN boarding_enrollments e ON e.student_id = s.id
       JOIN boarding_locations l ON l.id = e.sleep_location_id
      WHERE l.name = ? ORDER BY s.id`,
    DUTY_ROOM,
  );

const button = (page: Page, id: number) => page.locator(`button[data-student-id="${id}"]`);
const totalMeals = async (page: Page) => Number(await page.getByTestId("tong-suat").innerText());
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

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

const save = async (page: Page) => {
  const wait = page.waitForRequest((request) => "next-action" in request.headers());
  await page.getByRole("button", { name: "Lưu điểm danh" }).click();
  const request = await wait;
  await expect(page.getByText(/Đã lưu \d+ học sinh/).last()).toBeVisible();
  return request;
};

const item = (id: number, status = "excused") => ({
  studentId: id,
  status,
  expected: null,
});

// Test hỏng giữa chừng cũng không để lại ngày nghỉ cho các spec chạy sau.
test.afterEach(() => {
  query("DELETE FROM school_holidays WHERE name = 'Nghỉ bão'");
});

let saveRequest: Request;

test("GV trực điểm danh trên điện thoại, báo vắng thì suất ăn giảm đúng một", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto("/ban-tru/diem-danh");
  const before = await totalMeals(page);
  expect(before).toBe(64);

  await loginAs(page, "dutyTeacher");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/diem-danh");
  const mine = dutyRoomStudents();
  await expect(page.locator("button[data-student-id]")).toHaveCount(mine.length);
  await expect(page.getByRole("navigation", { name: "Menu giáo viên" })).toBeVisible();
  expect(await noSidewaysScroll(page)).toBe(true);
  for (const control of await page.locator("main button:visible, main select, main input").all()) {
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }

  // HTML và dữ liệu RSC không được mang điện thoại, ngày sinh hay mã học sinh.
  const html = await (await page.request.get("/diem-danh")).text();
  const rsc = await page.request.get("/diem-danh", { headers: { RSC: "1" } });
  expect(rsc.headers()["content-type"]).toContain("text/x-component");
  for (const text of [html, await rsc.text()]) {
    expect(text).toContain(mine[0].full_name);
    expect(text).not.toMatch(PHONE);
    expect(text).not.toMatch(/parentPhone|birthDate|HS0\d\d/);
  }

  const target = button(page, mine[0].id);
  await expect(target).toContainText("Có mặt");
  await target.click();
  await expect(target).toContainText("Vắng có phép");
  await target.click();
  await expect(target).toContainText("Vắng không phép");
  await target.click();
  await target.click();

  // Nút lưu không bị menu dưới che.
  const saveBox = (await page.getByRole("button", { name: "Lưu điểm danh" }).boundingBox())!;
  const navBox = (await page.getByRole("navigation", { name: "Menu giáo viên" }).boundingBox())!;
  expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(navBox.y);

  const answer = page.waitForResponse((response) => "next-action" in response.request().headers());
  saveRequest = await save(page);
  expect(await (await answer).text()).not.toMatch(PHONE);
  await expect(page.getByText(/Lưu lần cuối: .+, \d{2}:\d{2} \d{2}\/\d{2}\/\d{4}\./)).toBeVisible();
  expect(attendance(mine[0].id).status).toBe("excused");
  expect(attendance(mine[1].id).status).toBe("present");
  expect(count("boarding_attendance")).toBe(mine.length);
  await page.screenshot({ path: test.info().outputPath("gv-375.png") });

  await loginAs(page, "admin");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/ban-tru/diem-danh");
  expect(await totalMeals(page)).toBe(before - 1);
  await expect(page.getByRole("link", { name: "Xuất Excel" })).toHaveAttribute(
    "href",
    `/api/export/suat-an?date=${TODAY}`,
  );
  await page.screenshot({ path: test.info().outputPath("bgh-diem-danh.png"), fullPage: true });
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("button[data-student-id]").first()).toBeHidden();
  await page.screenshot({ path: test.info().outputPath("in-suat-an.png"), fullPage: true });
});

test("gọi thẳng action cho em ngoài quyền, ngày đã qua hoặc khi hết ca đều bị từ chối", async ({
  page,
}) => {
  await loginAs(page, "dutyTeacher");
  const mine = dutyRoomStudents();
  const outside = studentId("HS002");
  const before = count("boarding_attendance");

  // Một em hợp lệ đi cùng một em ngoài quyền: không ghi em nào.
  const allowed = { ...item(mine[1].id), expected: attendance(mine[1].id).id };
  let text = await replay(page, saveRequest, { date: TODAY, items: [allowed, item(outside)] });
  expect(text).toContain("ngoài quyền");
  expect(attendance(mine[1].id).status).toBe("present");
  expect(attendance(outside)).toBeUndefined();

  text = await replay(page, saveRequest, { date: "2027-01-11", items: [item(mine[0].id)] });
  expect(text).toContain("từ hôm nay trở đi");

  text = await replay(page, saveRequest, {
    date: "2027-01-15",
    items: [item(mine[0].id, "unexcused")],
  });
  expect(text).toContain("chỉ báo vắng có phép");

  query("UPDATE boarding_duties SET status = 'absent' WHERE date = ?", TODAY);
  await page.goto("/diem-danh");
  await expect(page.getByRole("main").getByRole("status")).toContainText("không có ca trực");
  await expect(page.locator("button[data-student-id]")).toHaveCount(0);
  text = await replay(page, saveRequest, { date: TODAY, items: [item(mine[1].id)] });
  expect(text).toContain("ngoài quyền");
  query("UPDATE boarding_duties SET status = 'planned' WHERE date = ?", TODAY);
  expect(count("boarding_attendance")).toBe(before);

  await page.goto("/diem-danh?ngay=2027-01-11");
  await expect(page.getByText("chỉ Ban giám hiệu sửa được")).toBeVisible();
  await expect(button(page, mine[0].id)).toBeDisabled();
});

test("không ghi đè thay đổi người khác đã lưu sau lúc tải trang", async ({ page }) => {
  await loginAs(page, "dutyTeacher");
  const [first, second] = dutyRoomStudents();
  await page.goto("/diem-danh");
  await expect(button(page, first.id)).toContainText("Vắng có phép");

  // Người khác sửa em thứ nhất (lưu tạo bản ghi mới).
  const admin = query<{ id: string }>("SELECT id FROM user WHERE role = 'admin'")[0].id;
  query("DELETE FROM boarding_attendance WHERE student_id = ? AND date = ?", first.id, TODAY);
  query(
    "INSERT INTO boarding_attendance (student_id, date, status, marked_by) VALUES (?, ?, 'unexcused', ?)",
    first.id,
    TODAY,
    admin,
  );

  // Chạm hai lần: "có phép" -> "không phép" -> "có mặt", khác với giá trị người kia vừa lưu.
  await button(page, first.id).click();
  await button(page, first.id).click();
  await button(page, second.id).click();
  await save(page);
  await expect(page.getByRole("alert").filter({ hasText: "Không ghi đè 1 em" })).toContainText(
    first.full_name,
  );
  expect(attendance(first.id).status).toBe("unexcused");
  expect(attendance(second.id).status).toBe("excused");
  await expect(button(page, first.id)).toContainText("Vắng không phép");
});

test("báo vắng trước cho ngày sau, hủy được; GV chủ nhiệm thấy lớp mình", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto("/ban-tru/diem-danh?ngay=2027-01-15");
  const total = await totalMeals(page);
  const id = studentId("HS001");
  await button(page, id).click();
  await save(page);
  await expect(page.getByTestId("tong-suat")).toHaveText(String(total - 1));
  expect(count("boarding_attendance") - dutyRoomStudents().length).toBe(1);

  await button(page, id).click();
  await expect(button(page, id)).toContainText("Có mặt");
  await save(page);
  await expect(page.getByTestId("tong-suat")).toHaveText(String(total));
  expect(attendance(id, "2027-01-15")).toBeUndefined();

  await loginAs(page, "homeroomTeacher");
  await page.goto("/diem-danh");
  await expect(page.locator("button[data-student-id]")).toHaveCount(8);
  await expect(page.getByRole("region", { name: "Lớp 6A" })).toBeVisible();
});

test("thêm học sinh, đăng ký mới tự đóng bản đang mở, chồng kiểu khác bị từ chối", async ({
  page,
}) => {
  await loginAs(page, "admin");
  await page.goto("/ban-tru/hoc-sinh");
  const addStudent = page.getByRole("button", { name: "Thêm học sinh" });
  await addStudent.click();
  await page.keyboard.press("Escape");
  await expect(addStudent).toBeFocused();
  await addStudent.click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Mã học sinh").fill("hs001");
  await dialog.getByLabel("Họ tên").fill("Trùng Mã");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog.getByText("Mã học sinh này đã có.")).toBeVisible();
  expect(studentId("hs001")).toBeUndefined();
  await dialog.getByLabel("Mã học sinh").fill("THU01");
  await dialog.getByLabel("Họ tên").fill("Đoàn Thử Nghiệm");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  // Lần đầu `next dev` biên dịch trang hồ sơ, máy tải nặng thì quá 5 giây.
  await expect(page).toHaveURL(/hoc-sinh\/\d+$/, { timeout: 30_000 });

  const add = async (from: string) => {
    await page.getByRole("button", { name: "Thêm đăng ký" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel("Từ ngày").fill(from);
    await dialog.getByLabel("Phòng ăn").selectOption({ label: "Phòng ăn 1" });
  };
  await add("2026-10-01");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog).toBeHidden();

  await add("2027-02-01");
  await expect(dialog.getByRole("status")).toContainText("kết thúc ngày 31/01/2027");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog).toBeHidden();
  const id = studentId("THU01");
  expect(
    query(
      "SELECT from_date, to_date FROM boarding_enrollments WHERE student_id = ? ORDER BY from_date",
      id,
    ),
  ).toEqual([
    { from_date: "2026-10-01", to_date: "2027-01-31" },
    { from_date: "2027-02-01", to_date: null },
  ]);

  await add("2026-11-01");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "Bị chồng ngày" }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Thêm đăng ký" })).toBeFocused();
  await page.screenshot({ path: test.info().outputPath("ho-so.png"), fullPage: true });
  for (const opener of [
    page.getByRole("button", { name: "Sửa thông tin" }),
    page.getByRole("button", { name: "Cho nghỉ học" }),
    page.getByRole("button", { name: "Xóa", exact: true }),
    page.getByRole("button", { name: "Sửa đăng ký từ 01/02/2027" }),
  ]) {
    await opener.click();
    await page.keyboard.press("Escape");
    await expect(opener).toBeFocused();
  }

  // Cho nghỉ học rồi khôi phục; em chưa điểm danh thì xóa được.
  for (const [open, after] of [
    ["Cho nghỉ học", "Khôi phục"],
    ["Khôi phục", "Cho nghỉ học"],
  ]) {
    await page.getByRole("button", { name: open }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Xác nhận" }).click();
    await expect(page.getByRole("button", { name: after })).toBeVisible();
  }
  await page.getByRole("button", { name: "Xóa", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Xóa" }).click();
  await expect(page).toHaveURL(/hoc-sinh$/);
  expect(studentId("THU01")).toBeUndefined();

  await page.goto(`/ban-tru/hoc-sinh/${dutyRoomStudents()[0].id}`);
  await expect(page.getByRole("button", { name: "Sửa thông tin" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Xóa", exact: true })).toHaveCount(0);
});

test("danh sách tìm không dấu và lọc theo lớp", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto("/ban-tru/hoc-sinh");
  await expect(page.getByRole("row")).toHaveCount(81);
  await page.screenshot({ path: test.info().outputPath("danh-sach.png") });
  await page.getByLabel("Lọc theo lớp").selectOption({ label: "Lớp 6A" });
  await page.getByLabel("Lọc theo đăng ký bán trú").selectOption("no");
  await expect(page.getByRole("row")).toHaveCount(3);
  const name = query<{ full_name: string }>("SELECT full_name FROM students WHERE code = 'HS009'")[0];
  const plain = name.full_name.normalize("NFD").replace(/\p{Mn}/gu, "").replace(/Đ/g, "D");
  await page.getByLabel("Tìm theo tên hoặc mã").fill(plain.toLowerCase());
  await expect(page.getByRole("link", { name: name.full_name })).toBeVisible();
});

test("gõ ngày bằng bàn phím chỉ chuyển trang khi Enter hoặc rời ô", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto("/ban-tru/diem-danh");
  const input = page.getByLabel("Ngày điểm danh");
  await expect(input).toBeEnabled();

  await input.focus();
  await page.keyboard.type("0115");
  await expect(input).toHaveValue("2027-01-15");
  await page.waitForTimeout(500);
  expect(page.url()).not.toContain("ngay=");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/ngay=2027-01-15$/);

  await expect(input).toBeEnabled();
  await input.focus();
  await page.keyboard.type("0112");
  await page.waitForTimeout(500);
  expect(page.url()).toContain("ngay=2027-01-15");
  await input.blur();
  await expect(page).toHaveURL(/ngay=2027-01-12$/);

  // Chọn bằng lịch (không qua bàn phím) thì chuyển ngay.
  await expect(input).toBeEnabled();
  await input.fill("2027-01-14");
  await expect(page).toHaveURL(/ngay=2027-01-14$/);
});

test("đổi đăng ký đang có hạn từ form: bản cũ đóng lại, bản mới phủ phần còn lại", async ({
  page,
}) => {
  await loginAs(page, "admin");
  const id = studentId("HS011");
  await page.goto(`/ban-tru/hoc-sinh/${id}`);
  await page.getByRole("button", { name: "Thêm đăng ký" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Từ ngày").fill("2027-02-01");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog).toBeHidden();
  expect(
    query(
      "SELECT from_date, to_date FROM boarding_enrollments WHERE student_id = ? ORDER BY from_date",
      id,
    ),
  ).toEqual([
    { from_date: "2026-09-07", to_date: "2027-01-31" },
    { from_date: "2027-02-01", to_date: null },
  ]);
});

test("cho nghỉ học không đổi suất ăn và điểm danh ngày đã qua", async ({ page }) => {
  await loginAs(page, "admin");
  const id = studentId("HS012");
  const total = async (date: string) => {
    await page.goto(`/ban-tru/diem-danh?ngay=${date}`);
    return totalMeals(page);
  };
  const past = await total("2027-01-12");
  const now = await total(TODAY);
  query(
    `INSERT INTO boarding_enrollments (student_id, from_date, weekdays) VALUES (?, '2027-06-01', '[2]')`,
    id,
  );

  await page.goto(`/ban-tru/hoc-sinh/${id}`);
  await page.getByRole("button", { name: "Cho nghỉ học" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("kết thúc ngày 12/01/2027");
  await confirm.getByRole("button", { name: "Xác nhận" }).click();
  await expect(page.getByRole("button", { name: "Khôi phục" })).toBeVisible();
  expect(
    query("SELECT from_date, to_date FROM boarding_enrollments WHERE student_id = ?", id),
  ).toEqual([{ from_date: "2026-09-07", to_date: "2027-01-12" }]);

  expect(await total(TODAY)).toBe(now - 1);
  await expect(button(page, id)).toHaveCount(0);
  expect(await total("2027-01-12")).toBe(past);
  // Vẫn sửa được điểm danh của em ở ngày đã qua.
  await button(page, id).click();
  await save(page);
  await expect(page.getByTestId("tong-suat")).toHaveText(String(past - 1));
  expect(attendance(id, "2027-01-12").status).toBe("excused");

  await page.goto(`/ban-tru/hoc-sinh/${id}`);
  await page.getByRole("button", { name: "Khôi phục" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Xác nhận" }).click();
  await expect(page.getByRole("button", { name: "Cho nghỉ học" })).toBeVisible();
  expect(await total(TODAY)).toBe(now - 1);
});

const HEADER = [
  "Mã học sinh", "Họ tên", "Ngày sinh", "Giới tính", "Lớp", "Điện thoại phụ huynh",
  "Bán trú (có/không)", "Phòng ăn", "Phòng ngủ", "Ghi chú ăn kiêng",
];

async function xlsxFile(rows: unknown[][]) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Học sinh");
  sheet.addRows([HEADER, ...rows]);
  return {
    name: "hoc-sinh.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
  };
}

async function preview(page: Page, file: Awaited<ReturnType<typeof xlsxFile>>) {
  await page.goto("/ban-tru/hoc-sinh");
  await page.getByRole("button", { name: "Nhập từ Excel" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("File Excel").setInputFiles(file);
  await dialog.getByRole("button", { name: "Xem trước" }).click();
  return dialog;
}

test("file có dòng lỗi báo đúng số dòng và không ghi gì", async ({ page }) => {
  await loginAs(page, "admin");
  const before = [count("students"), count("boarding_enrollments")];
  const dialog = await preview(
    page,
    await xlsxFile([
      ["NH01", "Lý Thử Một", "05/03/2015", "Nam", "6A", "", "không"],
      ["NH02", "Lý Thử Hai", "31/02/2015", "Nữ", "5C"],
      ["NH03", "Lý Thử Ba", "", "", "6A", { formula: "Z99" }],
    ]),
  );
  await expect(dialog.getByRole("alert")).toContainText("chưa ghi dòng nào");
  await expect(dialog.getByRole("listitem")).toHaveText([
    /^Dòng 3, cột Ngày sinh:/,
    /^Dòng 3, cột Lớp: Không có lớp "5C"/,
    /^Dòng 4, cột Điện thoại phụ huynh: Ô công thức không có kết quả/,
  ]);
  await expect(dialog.getByRole("button", { name: "Ghi dữ liệu" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("nhap-loi.png") });
  expect([count("students"), count("boarding_enrollments")]).toEqual(before);
});

test("nhập file đúng: xem trước rồi mới ghi", async ({ page }) => {
  await loginAs(page, "admin");
  const students = count("students");
  const phone = () =>
    query<{ parent_phone: string }>("SELECT parent_phone FROM students WHERE code = 'HS001'")[0];
  const oldPhone = phone();
  const dialog = await preview(
    page,
    await xlsxFile([
      ["NH01", "Lý Thử Một", new Date("2015-03-05T00:00:00Z"), "nam", "6a", 912345678, "Có", "Phòng ăn 1", "", "Không ăn cá"],
      ["NH02", "Lý Thử Hai", "07/04/2015", "Nữ", "6B"],
      ["HS001", "Tên Đã Sửa", "", "", "6A"],
    ]),
  );
  await expect(dialog.getByRole("status")).toContainText(
    "Sẽ ghi: tạo mới 2 học sinh, cập nhật 1 học sinh, thêm hoặc đổi 1 đăng ký",
  );
  expect(count("students")).toBe(students);
  await page.screenshot({ path: test.info().outputPath("nhap-xem-truoc.png") });
  await dialog.getByRole("button", { name: "Ghi dữ liệu" }).click();
  await expect(dialog.getByRole("status")).toContainText("Đã ghi");
  expect(count("students")).toBe(students + 2);
  expect(
    query("SELECT birth_date, gender, parent_phone FROM students WHERE code = 'NH01'"),
  ).toEqual([{ birth_date: "2015-03-05", gender: "male", parent_phone: "0912345678" }]);
  expect(
    query(
      `SELECT from_date, to_date, weekdays, diet_note FROM boarding_enrollments
        WHERE student_id = ?`,
      studentId("NH01"),
    ),
  ).toEqual([{ from_date: TODAY, to_date: null, weekdays: "[2,3,4,5,6]", diet_note: "Không ăn cá" }]);
  // Ô trống giữ thông tin cũ.
  expect(phone()).toEqual(oldPhone);

  // Bỏ em vừa thêm: spec danh mục chạy sau, trên cùng cơ sở dữ liệu, đếm đúng sĩ số lớp 6A.
  for (const code of ["NH01", "NH02"]) {
    query("DELETE FROM boarding_enrollments WHERE student_id = ?", studentId(code));
    query("DELETE FROM students WHERE code = ?", code);
  }
});

test("route nhập file chặn người không phải BGH, khác nguồn, file quá lớn và file hỏng", async ({
  page,
}) => {
  const url = "/ban-tru/hoc-sinh/nhap";
  const origin = process.env.BETTER_AUTH_URL!;
  const upload = (buffer: Buffer, name: string, from: string, mode = "commit") =>
    page.request.post(url, {
      headers: { origin: from },
      multipart: { fromDate: TODAY, mode, file: { name, mimeType: "application/zip", buffer } },
    });
  const good = (await xlsxFile([["NH09", "Lý Thử Chín", "", "", "6A"]])).buffer;

  await loginAs(page, "dutyTeacher");
  expect((await upload(good, "a.xlsx", origin)).status()).toBe(403);
  expect((await page.request.get(url)).status()).toBe(403);

  await loginAs(page, "admin");
  const template = await page.request.get(url);
  expect(template.headers()["content-disposition"]).toContain("mau-nhap-hoc-sinh.xlsx");
  expect((await upload(good, "a.xlsx", "http://vi-du.invalid")).status()).toBe(403);
  expect((await upload(Buffer.alloc(2 * 1024 * 1024 + 100_000), "a.xlsx", origin)).status()).toBe(413);
  for (const [buffer, name, message] of [
    [Buffer.alloc(2 * 1024 * 1024 + 10), "a.xlsx", "2 MB"],
    [good, "a.xls", ".xlsx"],
    [Buffer.from("PK\u0003\u0004 hỏng"), "a.xlsx", "File hỏng"],
  ] as const) {
    const result = await (await upload(buffer, name, origin)).json();
    expect(result.ok).toBe(false);
    expect(result.message).toContain(message);
  }
  expect(studentId("NH09")).toBeUndefined();
});

test("ngày nghỉ: suất ăn về 0, điểm danh bị khóa; xóa ngày nghỉ thì tính lại", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto("/ban-tru/diem-danh");
  const student = dutyRoomStudents()[0];
  await button(page, student.id).click();
  const adminRequest = await save(page);
  await page.reload();
  const before = await totalMeals(page);
  const records = count("boarding_attendance");
  const duties = count("boarding_duties");

  await page.goto("/danh-muc?tab=ngay-nghi");
  await page.getByRole("button", { name: "Thêm ngày nghỉ" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tên ngày nghỉ").fill("Nghỉ bão");
  await dialog.getByLabel("Từ ngày").fill(TODAY);
  await dialog.getByLabel("Đến ngày").fill(TODAY);
  await dialog.getByRole("button", { name: "Lưu" }).click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("lượt trực dự kiến");
  await expect(question).toContainText("lượt điểm danh");
  await question.getByRole("button", { name: "Vẫn lưu" }).click();
  await expect(dialog).toHaveCount(0);

  await page.goto("/ban-tru/diem-danh");
  expect(await totalMeals(page)).toBe(0);
  await expect(page.getByText("Trường nghỉ (Nghỉ bão): không nấu suất ăn.")).toBeVisible();
  await expect(page.getByRole("main").getByRole("status")).toContainText("trường nghỉ (Nghỉ bão)");
  await expect(page.locator("button[data-student-id]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Lưu điểm danh" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("bgh-ngay-nghi.png"), fullPage: true });

  const refused = "Ngày 13/01/2027 trường nghỉ (Nghỉ bão) nên không điểm danh.";
  const body = { date: TODAY, items: [{ ...item(student.id), expected: attendance(student.id).id }] };
  const status = attendance(student.id).status;
  expect(await replay(page, adminRequest, body)).toContain(refused);

  await loginAs(page, "dutyTeacher");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/diem-danh");
  await expect(page.getByRole("main").getByRole("status")).toContainText("trường nghỉ (Nghỉ bão)");
  await expect(page.locator("button[data-student-id]")).toHaveCount(0);
  expect(await noSidewaysScroll(page)).toBe(true);
  await page.screenshot({ path: test.info().outputPath("gv-ngay-nghi-375.png") });
  expect(await replay(page, saveRequest, body)).toContain(refused);
  expect(attendance(student.id).status).toBe(status);
  expect(count("boarding_attendance")).toBe(records);
  expect(count("boarding_duties")).toBe(duties);

  await loginAs(page, "admin");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/danh-muc?tab=ngay-nghi");
  await page.getByRole("button", { name: "Xóa ngày nghỉ Nghỉ bão" }).click();
  await question.getByRole("button", { name: "Xóa", exact: true }).click();
  await expect(question).toContainText("tính trở lại");
  await question.getByRole("button", { name: "Vẫn xóa" }).click();
  await expect(question).toHaveCount(0);

  await page.goto("/ban-tru/diem-danh");
  expect(await totalMeals(page)).toBe(before);
  expect(count("boarding_attendance")).toBe(records);
});
