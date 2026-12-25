import Database from "better-sqlite3";
import { expect, test, type Page } from "@playwright/test";
import { loginAs } from "./helpers/auth";
import { resetData } from "./helpers/data";

// Các test dùng chung dữ liệu nên chạy theo thứ tự. Hôm nay là thứ Tư 13/01/2027.
test.describe.configure({ mode: "serial" });
test.beforeAll(resetData);

const PATH = "/phan-cong";
const DATE = "2027-01-25";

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

const nameOf = (code: string) =>
  query<{ full_name: string }>("SELECT full_name FROM staff WHERE code = ?", code)[0].full_name;

/** GV (khác các mã đã cho) không có tiết nào trùng giờ với các tiết của những lớp đó do GV03 dạy. */
function freeTeachers(classNames: string[], except: string[]): string[] {
  const marks = classNames.map(() => "?").join(",");
  return query<{ code: string }>(
    `SELECT p.code FROM staff p WHERE p.kind = 'teacher' AND p.code NOT IN (${except.map(() => "?").join(",")})
     AND NOT EXISTS (
       SELECT 1 FROM timetable_slots mine
       JOIN staff old ON old.id = mine.staff_id AND old.code = 'GV03'
       JOIN classes c ON c.id = mine.class_id AND c.name IN (${marks})
       JOIN timetable_slots busy ON busy.version_id = mine.version_id AND busy.weekday = mine.weekday
         AND busy.session = mine.session AND busy.period = mine.period AND busy.staff_id = p.id)
     ORDER BY p.code`,
    ...except,
    ...classNames,
  ).map((row) => row.code);
}

const cell = (page: Page, name: string) => page.locator(`button[data-cell="${name}"]`);
const teacherRow = (page: Page, code: string) =>
  page.getByRole("row").filter({ has: page.getByRole("link", { name: nameOf(code), exact: true }) });

async function choose(page: Page, label: string | RegExp, option: string) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: new RegExp(`^${option}`) }).click();
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`${name}.png`), animations: "disabled" });

test.beforeEach(async ({ page }) => {
  await loginAs(page, "admin");
});

test("lưới theo lớp và bảng theo giáo viên hiện đúng số tiết; lọc và tìm tên", async ({ page }) => {
  await page.goto(PATH);
  await expect(page.getByText("Số liệu tại ngày 13/01/2027")).toBeVisible();
  await expect(page.getByRole("main").getByRole("status")).toContainText("Mọi lớp đủ tiết");
  await expect(cell(page, "6A|Toán")).toContainText(nameOf("GV03"));
  await expect(cell(page, "6A|Toán")).toContainText("4t");
  await expect(page.getByRole("link", { name: "Xuất Excel" })).toHaveAttribute(
    "href",
    /\/api\/export\/phan-cong\?semesterId=\d+&ngay=2027-01-13$/,
  );
  await shot(page, "luoi");

  await page.getByRole("link", { name: "Theo giáo viên" }).click();
  await expect(teacherRow(page, "GV03")).toContainText("vượt 4 tiết");
  // 24 tiết x 17 tuần = 408, hơn định mức 68 tiết.
  await expect(teacherRow(page, "GV03")).toContainText("408 tiết");
  await expect(teacherRow(page, "GV03")).toContainText("chênh +68");
  await expect(page.getByRole("link", { name: "Xuất Excel" })).toHaveAttribute(
    "href",
    /\/api\/export\/tong-hop-tiet\?semesterId=\d+&ngay=2027-01-13$/,
  );
  await shot(page, "giao-vien");

  await page.getByRole("searchbox").fill("le minh duc");
  await expect(page.getByRole("row")).toHaveCount(2);
  await page.getByRole("searchbox").fill("");
  await choose(page, "Lọc theo tình trạng", "Vượt định mức");
  await expect(teacherRow(page, "GV03")).toBeVisible();
  await expect(teacherRow(page, "GV13")).toHaveCount(0);
});

test("dùng bàn phím: mở ô, đóng hộp thoại thì tiêu điểm trở lại", async ({ page }) => {
  await page.goto(PATH);
  await cell(page, "6A|Tin").focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Lớp 6A - Tin học" });
  await expect(dialog).toBeVisible();
  const add = dialog.getByRole("button", { name: "Thêm giáo viên" });
  await add.focus();
  await page.keyboard.press("Enter");
  const form = page.getByRole("dialog", { name: /^Thêm giáo viên: / });
  await expect(form).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(add).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(cell(page, "6A|Tin")).toBeFocused();
});

test("phân công quá định mức vẫn lưu, hiện vượt 4 tiết và ô thừa tiết", async ({ page }) => {
  await page.goto(PATH);
  await cell(page, "6A|Tin").click();
  const dialog = page.getByRole("dialog", { name: "Lớp 6A - Tin học" });
  await dialog.getByRole("button", { name: "Thêm giáo viên" }).click();
  const form = page.getByRole("dialog", { name: /^Thêm giáo viên: / });
  // Mặc định chỉ hiện giáo viên có chuyên môn Tin.
  await form.getByRole("combobox", { name: "Giáo viên" }).click();
  await expect(page.getByRole("option", { name: new RegExp(nameOf("GV13")) })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await form.getByRole("checkbox", { name: "Hiện mọi giáo viên" }).check();
  await choose(page, "Giáo viên", nameOf("GV13"));
  await form.getByLabel("Số tiết mỗi tuần").fill("12");
  await form.getByRole("button", { name: "Lưu" }).click();
  await expect(form).toHaveCount(0);
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  await expect(dialog).toContainText("Thừa 12 tiết");
  await shot(page, "hop-thoai-o");
  await page.keyboard.press("Escape");

  await expect(cell(page, "6A|Tin")).toContainText("Thừa 12");
  await expect(page.getByRole("main").getByRole("status")).toContainText("1 ô thừa tiết");
  await page.getByRole("link", { name: "Theo giáo viên" }).click();
  await expect(teacherRow(page, "GV13")).toContainText("vượt 4 tiết");
  await expect(teacherRow(page, "GV13")).toContainText("chênh +68");

  // Chưa có tiết nào nên xóa được sau khi xác nhận.
  await page.getByRole("link", { name: "Theo lớp" }).click();
  await cell(page, "6A|Tin").click();
  await dialog.getByRole("button", { name: `Xóa phân công của ${nameOf("GV13")}` }).click();
  const confirm = page.getByRole("dialog", { name: "Xóa phân công" });
  await expect(confirm).toContainText("12 tiết/tuần");
  await confirm.getByRole("button", { name: "Xóa" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(dialog.getByRole("listitem")).toHaveCount(1);
});

test("xóa phân công có trong bản đã công bố bị từ chối", async ({ page }) => {
  await page.goto(PATH);
  await cell(page, "9A|Toán").click();
  await page.getByRole("button", { name: `Xóa phân công của ${nameOf("GV04")}` }).click();
  const confirm = page.getByRole("dialog", { name: "Xóa phân công" });
  await expect(confirm).toContainText("đã công bố nên không xóa được");
  await expect(confirm).toContainText("ngày kết thúc");
  await expect(confirm.getByRole("button", { name: "Xóa" })).toHaveCount(0);
  await confirm.getByRole("button", { name: "Đóng" }).first().click();
  await expect(cell(page, "9A|Toán")).toContainText(nameOf("GV04"));
});

test("sửa số tiết: câu hỏi nêu giá trị cũ, mới và số tiết dư", async ({ page }) => {
  await page.goto(PATH);
  await cell(page, "9A|Toán").click();
  await page.getByRole("button", { name: `Sửa phân công của ${nameOf("GV04")}` }).click();
  const form = page.getByRole("dialog", { name: /^Sửa phân công: / });
  await form.getByLabel("Số tiết mỗi tuần").fill("2");
  await form.getByRole("button", { name: "Lưu" }).click();
  const confirm = page.getByRole("dialog", { name: "Xác nhận thay đổi" });
  await expect(confirm).toContainText("Số tiết mỗi tuần: 4 → 2");
  await expect(confirm).toContainText("dư 2 tiết");
  await shot(page, "cau-hoi-sua");
  await confirm.getByRole("button", { name: "Hủy" }).click();
  await expect(confirm).toHaveCount(0);
});

test("ô xem tại ngày: gõ bằng bàn phím không mất tiêu điểm, Enter mới chuyển", async ({ page }) => {
  await page.goto(PATH);
  const input = page.getByLabel("Xem tại ngày");
  // Đợi trang chạy được JavaScript.
  await expect(page.getByRole("button", { name: "Chép từ học kỳ 1" })).toBeEnabled();
  await input.focus();
  await page.keyboard.type("01252027");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(DATE);
  await expect(page).not.toHaveURL(/ngay=/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`ngay=${DATE}`));
  await expect(page.getByText("Số liệu tại ngày 25/01/2027")).toBeVisible();
  // File xuất ra theo đúng ngày đang xem.
  await expect(page.getByRole("link", { name: "Xuất Excel" })).toHaveAttribute(
    "href",
    new RegExp(`/api/export/phan-cong\\?semesterId=\\d+&ngay=${DATE}$`),
  );
  await expect(input).toBeFocused();
});

test("đổi giáo viên từ ngày: trước ngày đó người cũ, từ ngày đó người mới, công bố được", async ({
  page,
}) => {
  const next = freeTeachers(["6A"], ["GV03"])[0];
  /** Cột "Tiết/tuần" của GV mới ở tab "Theo giáo viên". */
  const totalAt = async (date: string) => {
    await page.goto(`${PATH}?tab=giao-vien&ngay=${date}`);
    const text = await teacherRow(page, next).getByRole("cell").nth(2).innerText();
    return Number(text.replace(",", "."));
  };
  const before = await totalAt("2027-01-24");
  await page.goto(PATH);
  await cell(page, "6A|Toán").click();
  await page.getByRole("button", { name: `Đổi giáo viên từ ngày, thay ${nameOf("GV03")}` }).click();
  const form = page.getByRole("dialog", { name: /^Đổi giáo viên từ ngày: Toán lớp 6A/ });
  await form.getByLabel("Đổi từ ngày").fill(DATE);
  await form.getByRole("checkbox", { name: "Hiện mọi giáo viên" }).check();
  await choose(page, "Giáo viên mới", nameOf(next));
  await form.getByRole("button", { name: "Tiếp tục" }).click();
  const confirm = page.getByRole("dialog", { name: "Xác nhận thay đổi" });
  await expect(confirm).toContainText("4 tiết bị ảnh hưởng");
  await expect(confirm).toContainText("Sẽ tạo bản nháp thời khóa biểu");
  await shot(page, "cau-hoi");
  await confirm.getByRole("button", { name: "Đổi giáo viên" }).click();
  const notice = page.getByRole("status").filter({ hasText: "Bản nháp" });
  await expect(notice).toContainText("đã được tạo");
  await expect(cell(page, "6A|Toán")).toContainText("từ 25/01");
  await expect(cell(page, "6A|Toán")).toContainText(nameOf("GV03"));

  await page.goto(`${PATH}?ngay=2027-01-24`);
  await expect(cell(page, "6A|Toán")).toContainText(nameOf("GV03"));
  await page.goto(`${PATH}?ngay=${DATE}`);
  await expect(cell(page, "6A|Toán")).toContainText(nameOf(next));
  await expect(cell(page, "6A|Toán")).not.toContainText(nameOf("GV03"));
  await page.goto(`${PATH}?tab=giao-vien&ngay=${DATE}`);
  await expect(teacherRow(page, "GV03")).toContainText("đủ tiết");
  expect(await totalAt("2027-01-24")).toBe(before);
  expect(await totalAt(DATE)).toBe(before + 4);

  const [draft] = query<{ id: number; name: string }>(
    "SELECT id, name FROM timetable_versions WHERE status = 'draft' AND effective_from = ?",
    DATE,
  );
  await page.goto(`/thoi-khoa-bieu?ban=${draft.id}`);
  await page.getByRole("button", { name: "Công bố" }).click();
  const publish = page.getByRole("dialog", { name: `Công bố "${draft.name}"` });
  await publish.getByRole("button", { name: "Công bố" }).click();
  await expect(publish).toHaveCount(0);
  expect(
    query<{ total: number }>(
      "SELECT count(*) AS total FROM timetable_versions WHERE status = 'published' AND effective_from = ?",
      DATE,
    )[0].total,
  ).toBe(1);
});

test("giao cho người đang dạy cùng lớp-môn: gộp thành một phân công, một bản nháp công bố được", async ({
  page,
}) => {
  // KHTN lớp 9A: GV10 dạy 1 tiết, GV11 dạy 1 tiết, GV12 dạy 2 tiết.
  const date = "2027-02-22";
  const slots = (version: number) =>
    query<{ code: string; weekday: number; session: string; period: number }>(
      `SELECT p.code, s.weekday, s.session, s.period FROM timetable_slots s
       JOIN staff p ON p.id = s.staff_id AND p.code IN ('GV10', 'GV11')
       JOIN classes c ON c.id = s.class_id AND c.name = '9A'
       JOIN teaching_assignments a ON a.id = s.assignment_id
       JOIN subjects m ON m.id = a.subject_id AND m.code = 'KHTN'
       WHERE s.version_id = ? ORDER BY s.weekday, s.session, s.period`,
      version,
    );
  const [{ id: published }] = query<{ id: number }>(
    "SELECT id FROM timetable_versions WHERE status = 'published' ORDER BY effective_from DESC, id DESC LIMIT 1",
  );
  // GV11 không được bận lớp khác vào đúng tiết sắp nhận.
  for (const slot of slots(published).filter((item) => item.code === "GV10")) {
    query(
      `DELETE FROM timetable_slots WHERE version_id = ? AND weekday = ? AND session = ? AND period = ?
       AND staff_id = (SELECT id FROM staff WHERE code = 'GV11')`,
      published,
      slot.weekday,
      slot.session,
      slot.period,
    );
  }

  await page.goto(`${PATH}?ngay=${date}`);
  await cell(page, "9A|KHTN").click();
  await page.getByRole("button", { name: `Đổi giáo viên từ ngày, thay ${nameOf("GV10")}` }).click();
  const form = page.getByRole("dialog", { name: /^Đổi giáo viên từ ngày: Khoa học tự nhiên lớp 9A/ });
  await form.getByLabel("Đổi từ ngày").fill(date);
  await choose(page, "Giáo viên mới", nameOf("GV11"));
  await form.getByRole("button", { name: "Tiếp tục" }).click();
  const confirm = page.getByRole("dialog", { name: "Xác nhận thay đổi" });
  await expect(confirm).toContainText("gộp thành một phân công");
  await expect(confirm).toContainText(
    `${nameOf("GV11")} đang dạy 1 tiết, nhận thêm 1 tiết, thành 2 tiết/tuần`,
  );
  await expect(confirm).not.toContainText("phải để trống");
  await shot(page, "cau-hoi-gop");
  await confirm.getByRole("button", { name: "Đổi giáo viên" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Bản nháp" })).toContainText("đã được tạo");
  // Hộp thoại của ô vẫn mở, đóng lại để xem lưới.
  await page.keyboard.press("Escape");
  await expect(cell(page, "9A|KHTN")).toContainText(nameOf("GV11"));
  await expect(cell(page, "9A|KHTN")).toContainText("2t");
  await expect(cell(page, "9A|KHTN")).not.toContainText(nameOf("GV10"));
  await expect(cell(page, "9A|KHTN")).not.toContainText(/Thiếu|Thừa/);
  await shot(page, "luoi-sau-khi-gop");

  const [draft] = query<{ id: number; name: string }>(
    "SELECT id, name FROM timetable_versions WHERE status = 'draft'",
  );
  const before = slots(published).map((slot) => ({ ...slot, code: "GV11" }));
  expect(before).toHaveLength(2);
  expect(slots(draft.id)).toEqual(before);
  await page.goto(`/thoi-khoa-bieu?ban=${draft.id}`);
  await page.getByRole("button", { name: "Công bố" }).click();
  const publish = page.getByRole("dialog", { name: `Công bố "${draft.name}"` });
  await publish.getByRole("button", { name: "Công bố" }).click();
  await expect(publish).toHaveCount(0);
  expect(
    query("SELECT status FROM timetable_versions WHERE id = ?", draft.id),
  ).toEqual([{ status: "published" }]);
});

test("đổi nhiều lớp của một giáo viên cho hai người trong một lần", async ({ page }) => {
  const [first, second] = freeTeachers(["6B", "7A"], ["GV03"]);
  await page.goto(`${PATH}?tab=giao-vien&ngay=2027-03-01`);
  await page
    .getByRole("button", { name: `Đổi giáo viên từ ngày cho các lớp của ${nameOf("GV03")}` })
    .click();
  const form = page.getByRole("dialog", { name: /các lớp của/ });
  await form.getByLabel("Đổi từ ngày").fill("2027-03-01");
  await form.getByRole("checkbox", { name: "Hiện mọi giáo viên" }).check();
  await choose(page, /^Toán lớp 6B/, nameOf(first));
  await choose(page, /^Toán lớp 7A/, nameOf(second));
  await shot(page, "doi-nhieu-lop");
  await form.getByRole("button", { name: "Tiếp tục" }).click();
  const confirm = page.getByRole("dialog", { name: "Xác nhận thay đổi" });
  await expect(confirm).toContainText(`Toán lớp 6B: ${nameOf("GV03")} → ${nameOf(first)}`);
  await expect(confirm).toContainText(`Toán lớp 7A: ${nameOf("GV03")} → ${nameOf(second)}`);
  await confirm.getByRole("button", { name: "Đổi giáo viên" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(form).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Mở thời khóa biểu để xem và công bố" }),
  ).toBeVisible();
  // GV03 còn ba lớp 7B, 8A, 8B.
  await expect(teacherRow(page, "GV03")).toContainText("thiếu 8 tiết");

  // Bản nháp trên chưa công bố mà đổi tiếp ở ngày sau thì được báo trước.
  await page.goto(`${PATH}?tab=giao-vien&ngay=2027-04-05`);
  await page
    .getByRole("button", { name: `Đổi giáo viên từ ngày cho các lớp của ${nameOf("GV03")}` })
    .click();
  await form.getByRole("checkbox", { name: "Hiện mọi giáo viên" }).check();
  await choose(page, /^Toán lớp 7B/, nameOf(first));
  await form.getByRole("button", { name: "Tiếp tục" }).click();
  await expect(confirm).toContainText("CHƯA công bố được");
  await expect(confirm).toContainText("đã xử lý các tiết này");
  await shot(page, "cau-hoi-chua-cong-bo-duoc");
  await confirm.getByRole("button", { name: "Hủy" }).click();
});

test("chép phân công từ học kỳ 1", async ({ page }) => {
  const [row] = query<{ id: number; class_id: number; subject_id: number; staff_id: number }>(
    `SELECT a.id, a.class_id, a.subject_id, a.staff_id FROM teaching_assignments a
     JOIN classes c ON c.id = a.class_id AND c.name = '8A'
     JOIN subjects s ON s.id = a.subject_id AND s.code = 'CN'`,
  );
  query("DELETE FROM timetable_slots WHERE assignment_id = ?", row.id);
  query("DELETE FROM teaching_assignments WHERE id = ?", row.id);
  query(
    `INSERT INTO teaching_assignments (semester_id, class_id, subject_id, staff_id, periods_per_week)
     SELECT id, ?, ?, ?, 1 FROM semesters WHERE number = 1`,
    row.class_id,
    row.subject_id,
    row.staff_id,
  );

  await page.goto(PATH);
  await expect(cell(page, "8A|CN")).toContainText("Thiếu 2");
  await page.getByRole("button", { name: "Chép từ học kỳ 1" }).click();
  const confirm = page.getByRole("dialog", { name: "Chép phân công từ học kỳ 1" });
  await expect(confirm).toContainText("Chép 1 phân công");
  await expect(confirm).toContainText(`Lớp 8A: Công nghệ - ${nameOf("GV13")} (2)`);
  await shot(page, "cau-hoi-chep");
  await confirm.getByRole("button", { name: "Chép" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByText("Đã chép 1 phân công.")).toBeVisible();
  await expect(cell(page, "8A|CN")).toContainText("2t");
  await expect(cell(page, "8A|CN")).not.toContainText("Thiếu");
});
