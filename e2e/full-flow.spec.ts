/**
 * Một luồng liền mạch qua giao diện: đổi giáo viên, công bố thời khóa biểu, nghỉ và dạy thay, trực bán
 * trú, điểm danh, xuất Excel, trang tổng quan. Cơ sở dữ liệu chỉ được ĐỌC để đối chiếu.
 */
import Database from "better-sqlite3";
import ExcelJS from "exceljs";
import { expect, test, type Page } from "@playwright/test";
import { loginAs, setOwnIp, submitLogin } from "./helpers/auth";
import { resetData } from "./helpers/data";

test.beforeAll(resetData);

// Hôm nay là thứ Tư 13/01/2027; giáo viên mới dạy từ thứ Năm 14/01.
const TODAY = "2027-01-13";
const CHANGE = "2027-01-14";
const OLD = "Lê Minh Đức"; // GV03
const NEW = "Võ Thị Bích Ngọc"; // GV14, bận sáng thứ Ba tiết 4 nên một tiết phải xếp tay
const COVER = "Nguyễn Thị Hồng Nhung"; // GV01, tài khoản homeroomTeacher
const DUTY = "Lý Hoàng Nam"; // GV12, tài khoản dutyTeacher
const SLEEP_ROOM = "Phòng ngủ 3 (nam khối 8-9)";
const LESSON = "Thứ Năm 14/01/2027, tiết 4 buổi sáng, lớp 6A";

function query<T>(sql: string, ...params: unknown[]): T[] {
  const db = new Database(process.env.DATABASE_PATH!, { readonly: true });
  try {
    return db.prepare(sql).all(...params) as T[];
  } finally {
    db.close();
  }
}

/** Các tiết Toán lớp 6A trong một bản, dạng "giáo-viên thứ-buổi-tiết". */
const mathSlots = (versionId: number) =>
  query<{ item: string }>(
    `SELECT p.code || ' ' || s.weekday || '-' || s.session || '-' || s.period AS item
     FROM timetable_slots s JOIN staff p ON p.id = s.staff_id
     JOIN classes c ON c.id = s.class_id AND c.name = '6A'
     JOIN teaching_assignments a ON a.id = s.assignment_id
     JOIN subjects m ON m.id = a.subject_id AND m.code = 'TOAN'
     WHERE s.version_id = ? ORDER BY s.weekday, s.session, s.period`,
    versionId,
  ).map((row) => row.item);

async function choose(page: Page, label: string | RegExp, option: string | RegExp) {
  await page.getByRole("dialog").getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}

/** Bấm "Xuất Excel" trên trang đang mở và đọc file tải về. */
async function download(page: Page, fileName: string): Promise<ExcelJS.Workbook> {
  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { name: "Xuất Excel" }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe(fileName);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await file.path());
  return workbook;
}

/** Mỗi dòng của một sheet thành mảng giá trị; ô ngày đổi về `YYYY-MM-DD`. */
function rowsOf(workbook: ExcelJS.Workbook, name: string): unknown[][] {
  const sheet = workbook.getWorksheet(name);
  expect(sheet, `sheet ${name}`).toBeDefined();
  const rows: unknown[][] = [];
  sheet!.eachRow((row) => {
    const values = (row.values as unknown[]).slice(1);
    rows.push(values.map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v)));
  });
  return rows;
}

const region = (page: Page, name: string | RegExp) => page.getByRole("region", { name });
const shot = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });

test("từ phân công đến xuất Excel và trang tổng quan", async ({ page }) => {
  // `next dev` biên dịch từng trang ở lần mở đầu.
  test.setTimeout(300_000);
  let draft: { id: number; name: string };

  await test.step("đổi giáo viên Toán lớp 6A từ 14/01", async () => {
    await loginAs(page, "admin");
    await page.goto("/phan-cong");
    await page.locator('button[data-cell="6A|Toán"]').click();
    await page.getByRole("button", { name: `Đổi giáo viên từ ngày, thay ${OLD}` }).click();
    const form = page.getByRole("dialog", { name: /^Đổi giáo viên từ ngày: Toán lớp 6A/ });
    await form.getByLabel("Đổi từ ngày").fill(CHANGE);
    await form.getByRole("checkbox", { name: "Hiện mọi giáo viên" }).check();
    await form.getByRole("combobox", { name: "Giáo viên mới" }).click();
    await page.getByRole("option", { name: new RegExp(`^${NEW}`) }).click();
    await form.getByRole("button", { name: "Tiếp tục" }).click();
    const confirm = page.getByRole("dialog", { name: "Xác nhận thay đổi" });
    await expect(confirm).toContainText("4 tiết bị ảnh hưởng");
    await expect(confirm).toContainText("Sẽ tạo bản nháp thời khóa biểu");
    await confirm.getByRole("button", { name: "Đổi giáo viên" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Bản nháp" })).toContainText(
      "đã được tạo",
    );
    await page.goto(`/phan-cong?ngay=${CHANGE}`);
    await expect(page.locator('button[data-cell="6A|Toán"]')).toContainText(NEW);
    await expect(page.locator('button[data-cell="6A|Toán"]')).not.toContainText(OLD);

    const drafts = query<{ id: number; name: string }>(
      "SELECT id, name FROM timetable_versions WHERE status = 'draft' AND effective_from = ?",
      CHANGE,
    );
    expect(drafts).toHaveLength(1);
    draft = drafts[0]!;
  });

  await test.step("xếp tiết còn thiếu trong bản nháp rồi công bố", async () => {
    // Ba tiết tự chuyển sang người mới; tiết sáng thứ Ba trùng giờ nên nằm ở khay.
    expect(mathSlots(draft.id)).toEqual(["GV14 2-S-4", "GV14 5-S-4", "GV14 6-S-2"]);
    const [{ id: classId }] = query<{ id: number }>("SELECT id FROM classes WHERE name = '6A'");
    await page.goto(`/thoi-khoa-bieu?ban=${draft.id}&xem=lop&lop=${classId}`);
    const lesson = region(page, "Tiết còn lại").getByRole("button", {
      name: new RegExp(`^Toán.*${NEW}`),
    });
    await expect(lesson).toContainText("còn 1/4");
    await lesson.click();
    await page.locator(`button[data-cell="${classId}|7-S-1"]`).click();
    await expect(page.getByText("Đã xếp đủ tiết.")).toBeVisible();
    await expect(page.getByText("Đang lưu...")).toHaveCount(0);
    expect(mathSlots(draft.id)).toEqual(["GV14 2-S-4", "GV14 5-S-4", "GV14 6-S-2", "GV14 7-S-1"]);

    await page.getByRole("button", { name: "Công bố" }).click();
    const publish = page.getByRole("dialog", { name: `Công bố "${draft.name}"` });
    await publish.getByRole("button", { name: "Công bố" }).click();
    await expect(publish).toHaveCount(0);
    await expect
      .poll(() => query("SELECT status FROM timetable_versions WHERE id = ?", draft.id))
      .toEqual([{ status: "published" }]);
  });

  await test.step("giáo viên mới thấy lớp vừa nhận trong Lịch của tôi tuần sau", async () => {
    // Dữ liệu mẫu chưa có tài khoản cho người này nên BGH tạo trên web.
    await page.goto("/tai-khoan");
    await page.getByRole("button", { name: "Tạo tài khoản" }).click();
    const dialog = page.getByRole("dialog", { name: "Tạo tài khoản" });
    await dialog.getByRole("combobox", { name: "Nhân sự" }).click();
    await page.getByRole("option", { name: /^GV14 / }).click();
    await expect(dialog.getByLabel("Họ tên")).toHaveValue(NEW);
    const email = await dialog.getByLabel("Email đăng nhập").inputValue();
    await dialog.getByRole("button", { name: "Tạo ngẫu nhiên" }).click();
    const password = await dialog.getByLabel("Mật khẩu tạm").inputValue();
    await dialog.getByRole("button", { name: "Tạo tài khoản" }).click();
    await page.getByRole("button", { name: "Đã ghi lại" }).click();

    await page.context().clearCookies();
    await setOwnIp(page);
    await page.goto("/dang-nhap");
    await submitLogin(page, email, password);
    await expect(page).toHaveURL(/\/lich-cua-toi$/);

    const math = (day: RegExp) =>
      region(page, day).getByRole("listitem").filter({ hasText: "Lớp 6A · Toán" });
    await page.goto("/lich-cua-toi?tuan=2027-01-18");
    for (const [day, period] of [
      [/^Thứ Hai, 18\/01/, "Tiết 4"],
      [/^Thứ Năm, 21\/01/, "Tiết 4"],
      [/^Thứ Sáu, 22\/01/, "Tiết 2"],
      [/^Thứ Bảy, 23\/01/, "Tiết 1"],
    ] as const) {
      await expect(math(day)).toHaveCount(1);
      await expect(math(day)).toContainText(period);
    }
    await expect(page.getByRole("listitem").filter({ hasText: "Lớp 6A · Toán" })).toHaveCount(4);
    await loginAs(page, "admin");
  });

  await test.step("file Excel phân công và thời khóa biểu nêu giáo viên mới", async () => {
    await page.goto(`/phan-cong?ngay=${CHANGE}`);
    const assignments = rowsOf(
      await download(page, "phan-cong-hk2-2026-2027.xlsx"),
      "Lớp x môn",
    );
    const header = assignments.find((row) => row[0] === "Lớp")!;
    const row6A = assignments.find((row) => row[0] === "6A")!;
    expect(row6A[header.indexOf("Toán")]).toBe(`${NEW} (4)`);

    await page.goto(`/thoi-khoa-bieu?ban=${draft.id}&xem=gv`);
    const timetable = await download(
      page,
      `thoi-khoa-bieu-giao-vien-hk2-2026-2027-tu-${CHANGE}.xlsx`,
    );
    const lessons = (teacher: string) =>
      rowsOf(timetable, teacher)
        .flat()
        .filter((value) => value === "Toán\n6A");
    expect(lessons(NEW)).toHaveLength(4);
    expect(lessons(OLD)).toHaveLength(0);
  });

  await test.step("ghi nhận giáo viên mới nghỉ 13-14/01 và phân người dạy thay", async () => {
    await page.goto("/day-thay");
    await page.getByRole("button", { name: "Ghi nhận nghỉ" }).click();
    const dialog = page.getByRole("dialog", { name: "Ghi nhận nghỉ" });
    await choose(page, "Người nghỉ", new RegExp(NEW));
    await dialog.getByLabel("Từ ngày").fill(TODAY);
    await dialog.getByLabel("Đến ngày").fill(CHANGE);
    // Thứ Tư 2 tiết Tin; thứ Năm 2 tiết Tin và 1 tiết Toán 6A mới nhận.
    await expect(dialog.getByRole("status")).toContainText("Ảnh hưởng 5 tiết dạy và 0 ca trực");
    await dialog.getByRole("button", { name: "Lưu" }).click();
    await expect(dialog).toBeHidden();

    await page.goto(`/day-thay?tab=day-thay&tuan=2027-01-11`);
    const row = page.getByRole("row", { name: LESSON, exact: true });
    await expect(row).toContainText("Toán");
    await expect(row).toContainText("Chưa có người");
    await row.getByRole("button").click();
    await page.getByRole("dialog").getByRole("button", { name: `Phân ${COVER}` }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(row).toContainText(COVER);
    await expect(page.getByTestId("tom-tat")).toContainText("5 tiết cần dạy thay");
    await expect(page.getByTestId("tom-tat")).toContainText("4 tiết chưa có người");
  });

  await test.step("người dạy thay thấy tiết đó ở Lịch của tôi", async () => {
    await loginAs(page, "homeroomTeacher");
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/lich-cua-toi");
    const thursday = region(page, /^Thứ Năm, 14\/01/);
    const cover = thursday.getByRole("listitem").filter({ hasText: "Dạy thay" });
    await expect(cover).toHaveCount(1);
    await expect(cover).toContainText("Lớp 6A · Toán");
    await expect(cover).toContainText("Tiết 4");
    await expect(cover).toContainText(`thay ${NEW}`);
    await shot(page, "lich-nguoi-day-thay");
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await test.step("xếp một lượt trực ăn, xác nhận đã trực và tính công", async () => {
    await loginAs(page, "admin");
    await page.goto("/ban-tru/truc?tuan=2027-01-11");
    const cell = (shift: string, room: string) =>
      page.getByRole("group", { name: `${shift}, ${room}, Thứ Tư 13/01/2027`, exact: true });
    const meal = cell("Trực ăn trưa", "Phòng ăn 1");
    await expect(meal).not.toContainText(DUTY);
    await page
      .getByRole("button", { name: "Thêm người: Trực ăn trưa, Phòng ăn 1, Thứ Tư 13/01/2027" })
      .click();
    await page
      .getByRole("dialog", { name: "Thêm người trực" })
      .getByRole("button", { name: new RegExp(DUTY) })
      .click();
    await expect(meal).toContainText(DUTY);

    // Lượt ăn vừa xếp và lượt ngủ đã có sẵn của cùng người.
    for (const target of [meal, cell("Trực ngủ trưa", SLEEP_ROOM)]) {
      await target.getByRole("button", { name: new RegExp(DUTY) }).click();
      await page.getByRole("menuitem", { name: "Đã trực", exact: true }).click();
      await expect(target).toContainText("Đã trực");
    }

    await page.goto("/ban-tru/cong-truc?thang=2027-01");
    const total = page.getByRole("row", { name: /Tổng cộng/ });
    // 1 lượt ăn 50.000 và 1 lượt ngủ 80.000. Cột cuối là tổng tiền, so nguyên ô.
    await expect(total.getByRole("cell").last()).toHaveText("130.000 đ");
    const own = page.getByRole("row", { name: new RegExp(DUTY) });
    await expect(own.getByRole("cell").last()).toHaveText("130.000 đ");
  });

  await test.step("giáo viên trực điểm danh, báo vắng một em", async () => {
    await loginAs(page, "admin");
    await page.goto(`/ban-tru/diem-danh?ngay=${TODAY}`);
    await expect(page.getByTestId("tong-suat")).toHaveText("64");

    await loginAs(page, "dutyTeacher");
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/diem-danh");
    // Em đăng ký ăn hôm nay ở phòng mình trực, để suất ăn chắc chắn giảm.
    const [student] = query<{ id: number }>(
      `SELECT s.id FROM students s
       JOIN boarding_enrollments e ON e.student_id = s.id
       JOIN boarding_locations l ON l.id = e.sleep_location_id
       WHERE l.name = ? ORDER BY s.id LIMIT 1`,
      SLEEP_ROOM,
    );
    const button = page.locator(`button[data-student-id="${student!.id}"]`);
    await expect(button).toContainText("Có mặt");
    await button.click();
    await expect(button).toContainText("Vắng có phép");
    await page.getByRole("button", { name: "Lưu điểm danh" }).click();
    await expect(page.getByText(/Đã lưu \d+ học sinh/).last()).toBeVisible();
    expect(
      query("SELECT student_id, status FROM boarding_attendance WHERE status <> 'present'"),
    ).toEqual([{ student_id: student!.id, status: "excused" }]);
    await page.setViewportSize({ width: 1280, height: 800 });

    await loginAs(page, "admin");
    await page.goto(`/ban-tru/diem-danh?ngay=${TODAY}`);
    await expect(page.getByTestId("tong-suat")).toHaveText("63");
  });

  await test.step("file Excel suất ăn", async () => {
    const workbook = await download(page, `suat-an-${TODAY}.xlsx`);
    // Cột: tên, đăng ký, vắng, suất ăn.
    for (const sheet of ["Theo lớp", "Theo phòng ăn"]) {
      expect(rowsOf(workbook, sheet)).toContainEqual(["Tổng cộng", 64, 1, 63]);
    }
  });

  await test.step("file Excel công trực", async () => {
    await page.goto("/ban-tru/cong-truc?thang=2027-01");
    const rows = rowsOf(await download(page, "cong-truc-2027-01.xlsx"), "Công trực");
    const header = rows.find((row) => row[0] === "STT")!;
    const column = (title: string) => {
      const index = header.indexOf(title);
      expect(index, title).toBeGreaterThanOrEqual(0);
      return index;
    };
    const person = rows.find((row) => row[column("Người trực")] === DUTY)!;
    const total = rows.find((row) => row.includes("Tổng cộng"))!;
    for (const row of [person, total]) {
      expect(row[column("Trực ăn trưa (lượt)")]).toBe(1);
      expect(row[column("Trực ăn trưa (đồng)")]).toBe(50_000);
      expect(row[column("Trực ngủ trưa (đồng)")]).toBe(80_000);
      expect(row[column("Tổng lượt")]).toBe(2);
      expect(row[column("Tổng tiền (đồng)")]).toBe(130_000);
    }
  });

  await test.step("file Excel dạy thay", async () => {
    await page.goto("/day-thay?tab=tong-hop");
    const workbook = await download(page, "day-thay-2027-01-01-den-2027-01-31.xlsx");
    const detail = rowsOf(workbook, "Chi tiết");
    const header = detail.find((row) => row[0] === "Ngày")!;
    const at = (row: unknown[], title: string) => row[header.indexOf(title)];
    const lessons = detail.filter((row) => at(row, "Giáo viên vắng") === NEW);
    expect(lessons).toHaveLength(5);
    const covered = lessons.filter((row) => at(row, "Người dạy thay"));
    expect(covered).toHaveLength(1);
    expect(
      ["Ngày", "Tiết", "Lớp", "Môn", "Người dạy thay", "Tình trạng"].map((title) =>
        at(covered[0]!, title),
      ),
    ).toEqual([CHANGE, 4, "6A", "Toán", COVER, "Đã phân, chưa tới ngày"]);

    // Cột "Tổng cộng": đã dạy, chưa tới ngày, cần xem lại, đã phân, vắng, chưa có người.
    const total = rowsOf(workbook, "Tổng hợp").find((row) => row.includes("Tổng cộng"))!;
    expect(total.slice(3)).toEqual([0, 1, 0, 1, 5, 4]);
  });

  await test.step("trang tổng quan khớp", async () => {
    await page.goto("/tong-quan");
    const cover = region(page, "Dạy thay hôm nay");
    await expect(cover).toContainText("2 tiết chưa có người dạy thay");
    await expect(cover.getByRole("listitem")).toHaveCount(2);
    await expect(cover).toContainText(`(vắng ${NEW}): chưa có người`);
    const duties = region(page, "Ca trực hôm nay");
    await expect(duties).toContainText("0 ô trực chưa có người");
    await expect(
      duties.getByRole("listitem").filter({ hasText: "Trực ăn trưa, Phòng ăn 1:" }),
    ).toContainText(DUTY);
    const meals = region(page, "Suất ăn hôm nay");
    await expect(meals).toContainText("63 suất cần nấu");
    await expect(meals).toContainText("Đăng ký 64, báo vắng 1.");
    const changes = region(page, "Phân công sắp đổi");
    await expect(changes).toContainText(
      "1 thay đổi sắp tới (1 phân công bắt đầu, 0 khoảng sẽ lệch)",
    );
    await expect(changes).toContainText(`Từ 14/01/2027: lớp 6A, Toán do ${NEW} dạy`);
    await shot(page, "tong-quan");
  });
});
