import Database from "better-sqlite3";
import { expect, test, type Page } from "@playwright/test";
import { loginAs } from "./helpers/auth";
import { resetData } from "./helpers/data";

test.describe.configure({ mode: "serial" });
test.beforeAll(resetData);

/**
 * Bây giờ là 12:00 thứ Tư 13/01/2027. GV12 Lý Hoàng Nam (tài khoản `dutyTeacher`) dạy KHTN, thứ Tư
 * có tiết ở 6B, 7B, 9B, 7A và trực ngủ trưa; trực thứ Hai, Tư, Sáu. GV03 Lê Minh Đức dạy Toán, thứ
 * Tư có 3 tiết, thứ Năm có tiết 2 sáng lớp 7A.
 */
const [MON, , WED, THU, FRI] = [11, 12, 13, 14, 15].map((day) => `2027-01-${day}`);
const REASON = "Khám bệnh riêng tư";
const ROOM = "Phòng ngủ 3 (nam khối 8-9)";

function run(sql: string, ...params: unknown[]): void {
  const db = new Database(process.env.DATABASE_PATH!);
  try {
    db.prepare(sql).run(...params);
  } finally {
    db.close();
  }
}

const STAFF = "(SELECT id FROM staff WHERE code = ?)";

const addLeave = (code: string, date: string) =>
  run(
    `INSERT INTO leaves (staff_id, from_date, to_date, reason) VALUES (${STAFF}, ?, ?, ?)`,
    code,
    date,
    date,
    REASON,
  );

async function expectNoSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

const shot = (page: Page, name: string) =>
  page.screenshot({
    path: `test-results/${process.env.PORT}/overview-${name}.png`,
    fullPage: true,
  });

const day = (page: Page, name: RegExp) => page.getByRole("region", { name });

test("giáo viên xem tiết, ca trực, dạy thay và công trực của mình trên điện thoại", async ({
  page,
}) => {
  run(
    `UPDATE boarding_duties SET status = 'done', rate_vnd_snapshot = 80000 WHERE date = ? AND staff_id = ${STAFF}`,
    MON,
    "GV12",
  );
  // GV12 dạy thay tiết 2 sáng thứ Năm của GV03, và tự nghỉ thứ Sáu.
  addLeave("GV03", THU);
  run(
    `INSERT INTO substitutions (date, slot_id, session, period, absent_staff_id, substitute_staff_id)
     SELECT ?, id, session, period, staff_id, ${STAFF} FROM timetable_slots
     WHERE staff_id = ${STAFF} AND weekday = 5 AND session = 'S' AND period = 2`,
    THU,
    "GV12",
    "GV03",
  );
  addLeave("GV12", FRI);

  await page.setViewportSize({ width: 375, height: 667 });
  await loginAs(page, "dutyTeacher");
  await page.goto("/lich-cua-toi");

  const today = day(page, /^Thứ Tư, 13\/01/);
  await expect(today).toContainText("Hôm nay");
  await expect(today).toBeInViewport();
  await expect(today.getByRole("listitem")).toHaveCount(5);
  await expect(today.getByRole("listitem").nth(0)).toContainText("Lớp 6B · Khoa học tự nhiên");
  await expect(today.getByRole("listitem").nth(3)).toContainText("Trực ngủ trưa");
  await expect(today.getByRole("listitem").nth(3)).toContainText(`${ROOM} · Chưa xác nhận`);

  await expect(day(page, /^Thứ Năm/)).toContainText("Dạy thay thay Lê Minh Đức");
  await expect(day(page, /^Thứ Sáu/)).toContainText("Nghỉ Chưa có người dạy thay");
  await expect(day(page, /^Thứ Hai/)).toContainText("Đã trực");
  await expect(page.getByRole("main")).not.toContainText(REASON);

  const pay = day(page, /^Công trực tháng 01\/2027/);
  await expect(pay).toContainText("Tổng: 1 lượt đã trực");
  await expect(pay).toContainText("80.000 đ");
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: `test-results/${process.env.PORT}/overview-gv-375-mo.png` });
  await shot(page, "gv-375");

  await page.setViewportSize({ width: 1280, height: 800 });
  await expectNoSidewaysScroll(page);
  await shot(page, "gv-1280");

  await page.getByRole("link", { name: "Tuần sau" }).click();
  await expect(page).toHaveURL(/tuan=2027-01-18/);
  await expect(day(page, /^Thứ Hai, 18\/01/)).toContainText("Khoa học tự nhiên");
  await expect(page.getByText("Hôm nay", { exact: true })).toHaveCount(0);

  await page.goto("/lich-cua-toi?tuan=2027-02-08");
  await expect(day(page, /^Thứ Hai, 08\/02/)).toContainText("Trường nghỉ: Tết Nguyên đán");
});

test("giáo viên khác không thấy lịch của nhau và không vào được tổng quan", async ({ page }) => {
  await loginAs(page, "homeroomTeacher");
  await page.goto("/lich-cua-toi");
  const main = page.getByRole("main");
  await expect(day(page, /^Thứ Tư/)).toContainText("Ngữ văn");
  await expect(main).not.toContainText("Khoa học tự nhiên");
  await expect(main).not.toContainText(ROOM);
  await expect(main).toContainText("Chưa có lượt trực nào được xác nhận");

  await page.goto("/tong-quan");
  await expect(page).toHaveURL(/\/khong-co-quyen/);
});

test("BGH thấy đúng số ở từng khối sau khi thêm đơn nghỉ", async ({ page }) => {
  resetData();
  await loginAs(page, "admin");
  await page.goto("/tong-quan");
  const block = (name: string) => page.getByRole("region", { name });
  await expect(block("Dạy thay hôm nay")).toContainText("Ổn: không có tiết nào");
  await expect(block("Ca trực hôm nay")).toContainText("0 ô trực chưa có người");

  addLeave("GV03", WED);
  run(`DELETE FROM boarding_duties WHERE date = ? AND staff_id = ${STAFF}`, WED, "GV12");
  await page.reload();

  await expect(block("Dạy thay hôm nay")).toContainText("3 tiết chưa có người dạy thay");
  await expect(block("Dạy thay hôm nay")).toContainText("(vắng Lê Minh Đức): chưa có người");
  await expect(block("Ca trực hôm nay")).toContainText("1 ô trực chưa có người");
  await expect(block("Ca trực hôm nay")).toContainText(`${ROOM}: Chưa có người`);
  await expect(block("Suất ăn hôm nay")).toContainText("64 suất cần nấu");
  await expect(block("Lớp và môn lệch phân công")).toContainText("0 lớp-môn (thiếu 0, thừa 0)");
  await expect(block("Giáo viên thừa, thiếu tiết")).toContainText(
    "17 giáo viên (vượt 4, thiếu 13)",
  );
  await expect(block("Phân công sắp đổi")).toContainText("Ổn: không có thay đổi nào");
  await expect(block("Giáo viên thừa, thiếu tiết")).toContainText("Theo dõi");
  await expect(block("Giáo viên thừa, thiếu tiết")).not.toContainText("Cần xử lý");
  await expect(page.getByRole("main")).not.toContainText(REASON);
  await expectNoSidewaysScroll(page);
  await shot(page, "bgh-1280");

  await page.setViewportSize({ width: 375, height: 667 });
  await expectNoSidewaysScroll(page);
  await shot(page, "bgh-375");

  // Một phân công kết thúc sớm mà chưa có người thay.
  run(
    "UPDATE teaching_assignments SET to_date = '2027-03-31' WHERE id = (SELECT min(id) FROM teaching_assignments)",
  );
  await page.reload();
  const changes = block("Phân công sắp đổi");
  await expect(changes).toContainText(
    "1 thay đổi sắp tới (0 phân công bắt đầu, 1 khoảng sẽ lệch)",
  );
  await expect(changes).toContainText("Cần xử lý");
  await expect(changes.getByRole("listitem")).toHaveCount(1);
  expect((await changes.innerText()).match(/01\/04\/2027/g)).toHaveLength(1);

  await block("Dạy thay hôm nay").getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/day-thay\\?ngay=${WED}`));
});
