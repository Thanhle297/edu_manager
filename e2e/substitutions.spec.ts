import Database from "better-sqlite3";
import { expect, test, type Page, type Request } from "@playwright/test";
import { loginAs } from "./helpers/auth";
import { resetData } from "./helpers/data";

test.describe.configure({ mode: "serial" });
test.beforeAll(resetData);

/**
 * TKB mẫu là tất định. Bây giờ là 12:00 thứ Tư 13/01/2027. GV03 Lê Minh Đức dạy Toán:
 *   thứ Năm 14/01: sáng 2 (7A), 3 (6B), 4 (6A), 5 (7B); chiều 1 (8B), 2 (8A)
 *   thứ Sáu 15/01: sáng 1 (8B), 2 (6A), 3 (8A), 4 (6B)
 */
const [MON, TUE, WED, THU, FRI] = [11, 12, 13, 14, 15].map((day) => `2027-01-${day}`);
const BOARD = `/day-thay?tab=day-thay&tuan=${MON}`;
const REASON = "Khám bệnh riêng tư";
const DUC = "Lê Minh Đức";
const HA = "Phạm Thu Hà";
const LESSON = "Thứ Năm 14/01/2027, tiết 2 buổi sáng, lớp 7A";
const HOLIDAY = "Hội khỏe Phù Đổng";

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

const staffId = (code: string) =>
  query<{ id: number }>("SELECT id FROM staff WHERE code = ?", code)[0].id;

interface Slot {
  id: number;
  session: string;
  period: number;
  staff_id: number;
}

function slotOf(code: string, weekday: number, session: "S" | "C", period: number): Slot {
  return query<Slot>(
    "SELECT id, session, period, staff_id FROM timetable_slots WHERE staff_id = ? AND weekday = ? AND session = ? AND period = ?",
    staffId(code),
    weekday,
    session,
    period,
  )[0];
}

function addLeave(code: string, from: string, to = from, session: string | null = null) {
  query(
    "INSERT INTO leaves (staff_id, from_date, to_date, session, reason) VALUES (?, ?, ?, ?, ?)",
    staffId(code),
    from,
    to,
    session,
    REASON,
  );
}

function addSubstitution(date: string, slot: Slot, code: string) {
  query(
    "INSERT INTO substitutions (date, slot_id, session, period, absent_staff_id, substitute_staff_id) VALUES (?, ?, ?, ?, ?, ?)",
    date,
    slot.id,
    slot.session,
    slot.period,
    slot.staff_id,
    staffId(code),
  );
}

/** Các lượt dạy thay đang có, dạng "ngày mã-người-thay ghi-chú". */
const assigned = () =>
  query<{ item: string }>(
    `SELECT trim(date || ' ' || code || ' ' || coalesce(note, '')) AS item FROM substitutions
     JOIN staff ON staff.id = substitute_staff_id ORDER BY date, session DESC, period, code`,
  ).map((row) => row.item);

const leaveRows = () =>
  query<{ item: string }>(
    "SELECT code || ' ' || from_date || ' ' || to_date || ' ' || coalesce(session, '-') AS item FROM leaves JOIN staff ON staff.id = staff_id ORDER BY leaves.id",
  ).map((row) => row.item);

/** Bấm nút rồi giữ lại yêu cầu Server Action vừa gửi để gọi lại với dữ liệu khác. */
async function capture(page: Page, marker: string, click: () => Promise<void>) {
  const wait = page.waitForRequest(
    (request) =>
      "next-action" in request.headers() && (request.postData() ?? "").includes(marker),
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

const line = (page: Page, name: string) => page.getByRole("row", { name, exact: true });

async function openLesson(page: Page, name: string) {
  await line(page, name).getByRole("button").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: /^Người nhận được/ })).toBeVisible();
  return dialog;
}

async function openLeaveForm(page: Page) {
  await page.getByRole("button", { name: "Ghi nhận nghỉ" }).click();
  return page.getByRole("dialog", { name: "Ghi nhận nghỉ" });
}

async function choose(page: Page, label: string, option: string | RegExp) {
  await page.getByRole("dialog").getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}

let assignRequest: Request;
let saveLeaveRequest: Request;

test.beforeEach(async ({ page }) => {
  query("DELETE FROM substitutions");
  query("DELETE FROM leaves");
  query("UPDATE staff SET active = 1");
  query("DELETE FROM school_holidays WHERE name = ?", HOLIDAY);
  await loginAs(page, "admin");
});

test("ghi nhận nghỉ: xem trước và danh sách hiện đúng số tiết, ca trực", async ({ page }) => {
  const [{ duties }] = query<{ duties: number }>(
    "SELECT count(*) AS duties FROM boarding_duties WHERE staff_id = ? AND date BETWEEN ? AND ?",
    staffId("GV03"),
    THU,
    FRI,
  );
  await page.goto("/day-thay");
  let dialog = await openLeaveForm(page);
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog.getByText("Chưa chọn người nghỉ.")).toBeVisible();

  await choose(page, "Người nghỉ", new RegExp(DUC));
  await dialog.getByLabel("Từ ngày").fill(THU);
  await expect(dialog.getByLabel("Đến ngày")).toHaveValue(THU);
  await dialog.getByLabel("Đến ngày").fill(FRI);
  const status = dialog.getByRole("status");
  await expect(status).toContainText(`Ảnh hưởng 10 tiết dạy và ${duties} ca trực bán trú.`);
  await choose(page, "Thời gian nghỉ", "Buổi chiều");
  await expect(status).toContainText("Ảnh hưởng 2 tiết dạy");
  await choose(page, "Thời gian nghỉ", "Cả ngày");
  await expect(status).toContainText("Ảnh hưởng 10 tiết dạy");
  await dialog.getByLabel(/Lý do/).fill(REASON);
  await page.screenshot({ path: test.info().outputPath("ghi-nhan-nghi.png") });
  saveLeaveRequest = await capture(page, REASON, () =>
    dialog.getByRole("button", { name: "Lưu" }).click(),
  );
  await expect(dialog).toBeHidden();
  const row = page.getByRole("row", { name: new RegExp(DUC) });
  await expect(row).toContainText("14/01/2027 - 15/01/2027");
  await expect(row).toContainText(`10 tiết, ${duties} ca trực`);
  await expect(row).toContainText("10 tiết chưa có người dạy thay");
  await page.screenshot({ path: test.info().outputPath("nghi-phep.png"), fullPage: true });

  // Đơn chồng nhau của cùng một người bị chặn.
  dialog = await openLeaveForm(page);
  await choose(page, "Người nghỉ", new RegExp(DUC));
  await dialog.getByLabel("Từ ngày").fill(FRI);
  await choose(page, "Thời gian nghỉ", "Buổi sáng");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog).toContainText("đã có đơn nghỉ trùng: từ 14/01/2027 đến 15/01/2027");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Ghi nhận nghỉ" })).toBeFocused();

  // Bảo mẫu: không có tiết dạy, chỉ có ca trực.
  dialog = await openLeaveForm(page);
  await choose(page, "Người nghỉ", /Nguyễn Thị Lụa/);
  await dialog.getByLabel("Từ ngày").fill(THU);
  await expect(dialog.getByRole("status")).toContainText("Ảnh hưởng 0 tiết dạy và 1 ca trực");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog).toBeHidden();
  expect(leaveRows()).toEqual([`GV03 ${THU} ${FRI} -`, `BM01 ${THU} ${THU} -`]);

  await page.goto(BOARD);
  await expect(page.getByTestId("tom-tat")).toContainText("10 tiết cần dạy thay");
  await expect(page.getByTestId("tom-tat")).toContainText("10 tiết chưa có người");
  await expect(line(page, LESSON)).toContainText("Chưa có người");
  await expect(line(page, LESSON)).toContainText("Toán");
  const dutyList = page.getByRole("list", { name: "Ca trực bán trú bị ảnh hưởng" });
  await expect(dutyList).toContainText("Nguyễn Thị Lụa");
  await expect(
    dutyList.getByRole("listitem").filter({ hasText: "Nguyễn Thị Lụa" }).getByRole("link"),
  ).toHaveAttribute("href", `/ban-tru/truc?tuan=${THU}`);

  // Lọc theo người và khoảng ngày.
  await page.goto(`/day-thay?tab=nghi-phep&nguoi=${staffId("BM01")}`);
  await expect(page.getByRole("row", { name: /Nguyễn Thị Lụa/ })).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(DUC) })).toHaveCount(0);
  await page.goto("/day-thay?tab=nghi-phep&tu=2027-02-01&den=2027-02-28");
  await expect(page.getByText("Không có đơn nghỉ nào trong khoảng này.")).toBeVisible();
});

test("gợi ý đúng thứ hạng, người đang có tiết không được gợi ý; gán, ghi chú, bỏ gán", async ({
  page,
}) => {
  addLeave("GV03", THU, FRI);
  await page.goto(BOARD);
  let dialog = await openLesson(page, LESSON);
  // Cùng môn và cùng tổ trước; rồi người đang dạy lớp 7A, ít tiết trong ngày rồi trong tuần hơn.
  const ranked = dialog.getByRole("list", { name: "Người nhận được", exact: true }).getByRole("listitem");
  for (const [index, name] of [
    HA,
    "Trần Thị Minh Tâm",
    "Trịnh Đình Hải",
    "Mai Xuân Tùng",
    "Đặng Thị Mai",
  ].entries()) {
    await expect(ranked.nth(index)).toContainText(name);
  }
  await expect(ranked.first()).toContainText("Cùng môn Toán");
  await expect(ranked.first()).toContainText("Cùng tổ chuyên môn");
  await expect(ranked.first()).toContainText("Có 3 tiết trong ngày, 11 tiết trong tuần");
  await expect(ranked.nth(1)).toContainText("Đang dạy lớp 7A");
  await expect(ranked.filter({ hasText: "Nguyễn Thị Hồng Nhung" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("goi-y.png") });

  await dialog.getByLabel("Tìm giáo viên").fill("hong nhung");
  const blocked = dialog.getByRole("list", { name: "Người không nhận được" });
  await expect(blocked.getByRole("listitem")).toHaveCount(1);
  await expect(blocked).toContainText("Đang dạy lớp 7B tiết này");
  await page.screenshot({ path: test.info().outputPath("khong-nhan-duoc.png") });

  await dialog.getByLabel("Tìm giáo viên").fill("thu ha");
  await dialog.getByLabel(/Ghi chú/).fill("Mang theo đề kiểm tra");
  assignRequest = await capture(page, "expected", () =>
    dialog.getByRole("button", { name: `Phân ${HA}` }).click(),
  );
  await expect(dialog).toBeHidden();
  await expect(line(page, LESSON)).toContainText(HA);
  await expect(line(page, LESSON)).toContainText("Mang theo đề kiểm tra");
  await expect(line(page, LESSON).getByRole("button")).toBeFocused();
  expect(assigned()).toEqual([`${THU} GV04 Mang theo đề kiểm tra`]);
  await page.screenshot({ path: test.info().outputPath("bang.png"), fullPage: true });

  // Người vừa nhận tiết này không còn được gợi ý cho tiết khác cùng giờ, và số tiết tăng lên.
  dialog = await openLesson(page, "Thứ Năm 14/01/2027, tiết 3 buổi sáng, lớp 6B");
  await expect(dialog.getByRole("list", { name: "Người nhận được", exact: true })).not.toContainText(HA);
  await page.keyboard.press("Escape");

  dialog = await openLesson(page, LESSON);
  await expect(dialog.getByRole("listitem").filter({ hasText: HA })).toContainText("Đang phân");
  await dialog.getByLabel(/Ghi chú/).fill("Ôn tập");
  await dialog.getByRole("button", { name: "Lưu ghi chú" }).click();
  await expect(line(page, LESSON)).toContainText("Ôn tập");
  dialog = await openLesson(page, LESSON);
  await dialog.getByRole("button", { name: "Phân Trịnh Đình Hải" }).click();
  await expect(line(page, LESSON)).toContainText("Trịnh Đình Hải");
  expect(assigned()).toEqual([`${THU} GV15 Ôn tập`]);

  dialog = await openLesson(page, LESSON);
  await dialog.getByRole("button", { name: "Bỏ phân công" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Bỏ phân công" }).click();
  await expect(line(page, LESSON)).toContainText("Chưa có người");
  expect(assigned()).toEqual([]);
});

test("gọi thẳng action: mọi trường hợp không hợp lệ đều bị từ chối", async ({ page }) => {
  addLeave("GV03", THU, FRI);
  const slot = slotOf("GV03", 5, "S", 2);
  const base = { date: THU, slotId: slot.id, staffId: staffId("GV04"), note: null, expected: null };
  const attempt = (more: object) => replay(page, assignRequest, { ...base, ...more });

  // Người đang có tiết.
  expect(await attempt({ staffId: staffId("GV01") })).toContain("Đang dạy lớp 7B tiết này");
  // Người có ca trực ăn 11:15-12:15 chồng tiết 5 sáng 10:50-11:35.
  const [duty] = query<{ code: string }>(
    `SELECT code FROM boarding_duties d JOIN staff s ON s.id = d.staff_id
     JOIN boarding_shifts sh ON sh.id = d.shift_id
     WHERE d.date = ? AND sh.kind = 'an' AND s.kind = 'teacher' ORDER BY code LIMIT 1`,
    THU,
  );
  const fifth = slotOf("GV03", 5, "S", 5).id;
  expect(await attempt({ slotId: fifth, staffId: staffId(duty.code) })).toContain(
    "Trực ăn trưa",
  );
  // Tiết không có đơn nghỉ, kể cả khi người đó nghỉ buổi khác.
  addLeave("GV01", THU, THU, "C");
  expect(await attempt({ slotId: slotOf("GV01", 5, "S", 2).id })).toContain("không có đơn nghỉ");
  // Ngày không khớp thứ của tiết, dù vẫn trong đơn nghỉ.
  expect(await attempt({ date: FRI })).toContain("là Thứ Sáu, còn tiết này học vào Thứ Năm");
  // Tiết không thuộc bản TKB hiệu lực ngày đó: thứ Năm 07/01 trước khi áp dụng TKB.
  addLeave("GV03", "2027-01-07");
  expect(await attempt({ date: "2027-01-07" })).toContain(
    "không có trong thời khóa biểu áp dụng ngày 07/01/2027",
  );
  // Bảo mẫu, chính người vắng, người đang nghỉ, người và tiết không tồn tại.
  expect(await attempt({ staffId: staffId("BM01") })).toContain("Là bảo mẫu");
  expect(await attempt({ staffId: staffId("GV03") })).toContain("Là giáo viên của chính tiết này");
  addLeave("GV04", THU, THU, "S");
  expect(await attempt({})).toContain("Đang nghỉ phép buổi này");
  expect(await attempt({ staffId: 9999 })).toContain("Không tìm thấy giáo viên này");
  expect(await attempt({ slotId: 9999 })).toContain("Không tìm thấy tiết cần dạy thay");
  expect(await attempt({ date: "2027-02-30" })).toContain("Chưa chọn ngày hợp lệ");
  // Đã nhận dạy thay lớp khác cùng tiết.
  addLeave("GV02", THU);
  addSubstitution(THU, slotOf("GV02", 5, "S", 2), "GV15");
  expect(await attempt({ staffId: staffId("GV15") })).toContain("Đã nhận dạy thay lớp 8B tiết này");
  expect(assigned()).toEqual([`${THU} GV15`]);

  // Người có ca trực hiện đúng lý do trên giao diện.
  await page.goto(BOARD);
  const dialog = await openLesson(page, "Thứ Năm 14/01/2027, tiết 5 buổi sáng, lớp 7B");
  await dialog.getByText(/^Người không nhận được/).click();
  await expect(
    dialog.locator(`li[data-staff-id="${staffId(duty.code)}"]`),
  ).toContainText("trùng giờ tiết này");
});

test("ngày trường nghỉ: nêu tên thay cho tiết, không phân được, lượt đã ghi giữ nguyên nhưng không tính", async ({
  page,
}) => {
  addLeave("GV03", THU, FRI);
  addSubstitution(THU, slotOf("GV03", 5, "S", 2), "GV04");
  // Người dạy thay cũng nghỉ nên lượt này vốn cần xem lại.
  addSubstitution(THU, slotOf("GV03", 5, "S", 3), "GV15");
  addLeave("GV15", THU, THU, "S");
  await page.goto(BOARD);
  const summary = page.getByTestId("tom-tat");
  await expect(summary).toContainText("1 tiết cần xem lại");
  const before = await summary.textContent();
  const records = assigned();

  const addHoliday = () =>
    query(
      "INSERT INTO school_holidays (school_year_id, name, from_date, to_date) SELECT id, ?, ?, ? FROM school_years",
      HOLIDAY,
      THU,
      THU,
    );
  addHoliday();
  await page.goto(BOARD);
  const closed = page.getByRole("row", { name: `Thứ Năm 14/01/2027 Trường nghỉ: ${HOLIDAY}` });
  await expect(closed).toBeVisible();
  await expect(page.getByRole("row", { name: /^Thứ Năm/ })).toHaveCount(1);
  await expect(summary).toHaveText("4 tiết cần dạy thay: 0 tiết đã có người, 4 tiết chưa có người.");
  await page.screenshot({ path: test.info().outputPath("tuan-co-ngay-nghi.png"), fullPage: true });
  await page.emulateMedia({ media: "print" });
  await expect(closed).toBeVisible();
  await page.pdf({ path: test.info().outputPath("tuan-co-ngay-nghi.pdf"), preferCSSPageSize: true });
  await page.emulateMedia({ media: "screen" });
  await page.goto(`/day-thay?ngay=${THU}`);
  await expect(closed).toBeVisible();
  await expect(page.getByText("Không có tiết nào vắng giáo viên.")).toHaveCount(0);

  // Gán cho tiết chưa có người, đổi người hoặc sửa ghi chú của lượt đã ghi đều bị từ chối.
  const reason = `Ngày 14/01/2027 trường nghỉ (${HOLIDAY})`;
  const [{ id }] = query<{ id: number }>(
    "SELECT id FROM substitutions WHERE substitute_staff_id = ?",
    staffId("GV04"),
  );
  const seen = { id, staffId: staffId("GV04"), note: null };
  for (const body of [
    { slotId: slotOf("GV03", 5, "S", 4).id, staffId: staffId("GV14"), note: null, expected: null },
    { slotId: slotOf("GV03", 5, "S", 2).id, staffId: staffId("GV14"), note: null, expected: seen },
    { slotId: slotOf("GV03", 5, "S", 2).id, staffId: staffId("GV04"), note: "Đổi", expected: seen },
  ]) {
    expect(await replay(page, assignRequest, { date: THU, ...body })).toContain(reason);
  }
  expect(assigned()).toEqual(records);

  // Đơn nghỉ và tổng tháng không đếm ngày nghỉ.
  await page.goto("/day-thay");
  await expect(page.getByRole("row", { name: new RegExp(DUC) })).toContainText("4 tiết, ");
  const dialog = await openLeaveForm(page);
  await choose(page, "Người nghỉ", /Nguyễn Thị Hồng Nhung/);
  await dialog.getByLabel("Từ ngày").fill(THU);
  await expect(dialog.getByRole("status")).toContainText("Ảnh hưởng 0 tiết dạy và 0 ca trực");
  await page.goto("/day-thay?tab=tong-hop");
  await expect(page.getByRole("row", { name: new RegExp(`^${DUC}`) }).getByRole("cell")).toHaveText([
    `${DUC} (GV03)`,
    ...["0", "0", "0", "0", "4", "4"],
  ]);
  await expect(page.getByRole("row", { name: new RegExp(`^${HA}`) })).toHaveCount(0);

  // Bỏ ngày nghỉ thì mọi thứ trở lại như cũ.
  query("DELETE FROM school_holidays WHERE name = ?", HOLIDAY);
  await page.goto(BOARD);
  await expect(summary).toHaveText(before!);
  await expect(line(page, LESSON)).toContainText(HA);

  // Xóa đơn nghỉ khi lượt dạy thay rơi vào ngày nghỉ: hỏi lại, nêu số lượt được giữ và không xóa lượt đó.
  addHoliday();
  await page.goto("/day-thay");
  await page.getByRole("button", { name: new RegExp(`^Xóa đơn nghỉ của ${DUC}`) }).click();
  const question = page.getByRole("alertdialog");
  await question.getByRole("button", { name: "Xóa" }).click();
  const kept = question.getByRole("alert");
  await expect(kept).toContainText("Giữ lại 2 lượt dạy thay rơi vào ngày trường nghỉ");
  await expect(kept).toContainText("các lượt này không tính");
  await expect(kept).toContainText(LESSON);
  expect(leaveRows()).toHaveLength(2);
  await page.screenshot({ path: test.info().outputPath("xoa-don-trong-ngay-nghi.png") });
  await question.getByRole("button", { name: "Xóa" }).click();
  await expect(page.getByText("Đã xóa đơn nghỉ.")).toBeVisible();
  expect(leaveRows()).toEqual([`GV15 ${THU} ${THU} S`]);
  expect(assigned()).toEqual(records);
});

test("người đang dạy thay xin nghỉ: cảnh báo, hỏi lại, rồi nêu lượt cần đổi người", async ({
  page,
}) => {
  addLeave("GV03", THU, FRI);
  addSubstitution(THU, slotOf("GV03", 5, "S", 2), "GV04");
  await page.goto("/day-thay");
  const dialog = await openLeaveForm(page);
  await choose(page, "Người nghỉ", new RegExp(HA));
  await dialog.getByLabel("Từ ngày").fill(THU);
  await expect(dialog.getByRole("status")).toContainText("đang được phân dạy thay 1 lượt");
  await expect(dialog.getByRole("list", { name: /cần tìm người khác/ })).toContainText(LESSON);
  await dialog.getByRole("button", { name: "Lưu" }).click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("cần tìm người khác");
  await expect(question).toContainText(LESSON);
  expect(leaveRows()).toHaveLength(1);
  await page.screenshot({ path: test.info().outputPath("hoi-lai.png") });
  await question.getByRole("button", { name: "Vẫn lưu" }).click();
  await expect(page.getByText("Đã ghi nhận đơn nghỉ.")).toBeVisible();
  expect(leaveRows()).toHaveLength(2);
  expect(assigned()).toEqual([`${THU} GV04`]);

  await page.goto(BOARD);
  await expect(page.getByTestId("tom-tat")).toContainText("1 tiết cần xem lại");
  await expect(line(page, LESSON)).toContainText("Đang nghỉ phép buổi này");
  await expect(line(page, LESSON).getByRole("button")).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath("can-xem-lai.png"), fullPage: true });
  const assign = await openLesson(page, LESSON);
  await assign.getByRole("button", { name: "Phân Trịnh Đình Hải" }).click();
  await expect(line(page, LESSON)).not.toContainText("Cần xem lại");
  expect(assigned()).toEqual([`${THU} GV15`]);
});

test("rút ngắn đơn nghỉ: hỏi lại, xóa đúng lượt chưa qua, giữ lượt đã qua", async ({ page }) => {
  // GV02 nghỉ thứ Hai đến thứ Năm; đã phân cả tiết đã qua (thứ Hai) lẫn sắp tới (thứ Năm).
  addLeave("GV02", MON, THU);
  addSubstitution(MON, slotOf("GV02", 2, "S", 2), "GV15");
  addSubstitution(TUE, slotOf("GV02", 3, "S", 2), "GV14");
  addSubstitution(THU, slotOf("GV02", 5, "S", 1), "GV18");
  await page.goto("/day-thay");
  await page.getByRole("button", { name: /^Sửa đơn nghỉ của Trần Văn Khải/ }).click();
  const dialog = page.getByRole("dialog", { name: "Sửa đơn nghỉ" });
  await dialog.getByLabel("Từ ngày").fill(TUE);
  await dialog.getByLabel("Đến ngày").fill(TUE);
  await dialog.getByRole("button", { name: "Lưu" }).click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("Sẽ xóa 1 lượt dạy thay không còn thuộc đơn nghỉ");
  await expect(question).toContainText("Thứ Năm 14/01/2027, tiết 1 buổi sáng, lớp 9B");
  await expect(question).toContainText("Giữ lại 1 lượt dạy thay đã diễn ra");
  await expect(question).toContainText("Thứ Hai 11/01/2027, tiết 2 buổi sáng, lớp 9A");
  await page.screenshot({ path: test.info().outputPath("rut-ngan.png") });
  await question.getByRole("button", { name: "Hủy" }).click();
  await expect(question).toBeHidden();
  expect(assigned()).toHaveLength(3);
  expect(leaveRows()).toEqual([`GV02 ${MON} ${THU} -`]);

  // Có người vừa phân thêm một lượt sau khi câu hỏi hiện ra: không được xóa âm thầm.
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(question).toBeVisible();
  addSubstitution(THU, slotOf("GV02", 5, "S", 2), "GV17");
  await question.getByRole("button", { name: "Vẫn lưu" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Sẽ xóa 2 lượt dạy thay");
  expect(assigned()).toHaveLength(4);
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(question).toContainText("Sẽ xóa 2 lượt dạy thay");
  await question.getByRole("button", { name: "Vẫn lưu" }).click();
  await expect(page.getByText("Đã lưu đơn nghỉ.")).toBeVisible();
  expect(leaveRows()).toEqual([`GV02 ${TUE} ${TUE} -`]);
  expect(assigned()).toEqual([`${MON} GV15`, `${TUE} GV14`]);

  await page.goto(BOARD);
  const kept = line(page, "Thứ Hai 11/01/2027, tiết 2 buổi sáng, lớp 9A");
  await expect(kept).toContainText("không còn đơn nghỉ");
  await expect(kept).toContainText("Đã qua");

  // Xóa đơn cũng hỏi lại; lượt đã qua ngày vẫn giữ.
  await page.goto("/day-thay");
  await page.getByRole("button", { name: /^Xóa đơn nghỉ của Trần Văn Khải/ }).click();
  const remove = question.getByRole("button", { name: "Xóa" });
  await remove.click();
  await expect(question.getByRole("alert")).toContainText("Giữ lại 1 lượt dạy thay đã diễn ra");
  expect(leaveRows()).toHaveLength(1);
  await remove.click();
  await expect(question).toBeHidden();
  expect(leaveRows()).toEqual([]);
  expect(assigned()).toEqual([`${MON} GV15`, `${TUE} GV14`]);
});

test("xóa đơn trong hôm nay: giữ lượt đã hết tiết, xóa lượt chưa dạy", async ({ page }) => {
  // Lúc 12:00: tiết 3 sáng (hết 09:55) đã dạy xong, tiết 1 chiều (từ 14:00) thì chưa.
  addLeave("GV02", WED);
  addSubstitution(WED, slotOf("GV02", 4, "S", 3), "GV15");
  addSubstitution(WED, slotOf("GV02", 4, "C", 1), "GV14");
  await page.goto("/day-thay");
  await page.getByRole("button", { name: /^Xóa đơn nghỉ của Trần Văn Khải/ }).click();
  const question = page.getByRole("alertdialog");
  const remove = question.getByRole("button", { name: "Xóa" });
  await remove.click();
  const reason = question.getByRole("alert");
  await expect(reason).toContainText(/Sẽ xóa 1 lượt [^.]*tiết 1 buổi chiều, lớp 9A/);
  await expect(reason).toContainText(/Giữ lại 1 lượt [^.]*tiết 3 buổi sáng, lớp 8A/);
  await remove.click();
  await expect(question).toBeHidden();
  expect(leaveRows()).toEqual([]);
  expect(assigned()).toEqual([`${WED} GV15`]);

  // Người đã dạy vẫn được tính, người không còn đơn nghỉ thì không bị tính vắng.
  await page.goto("/day-thay?tab=tong-hop");
  await expect(page.getByRole("row", { name: /Trịnh Đình Hải/ }).getByRole("cell")).toHaveText([
    "Trịnh Đình Hải (GV15)",
    ...["1", "0", "0", "1", "0", "0"],
  ]);
  await expect(page.getByRole("row", { name: /Trần Văn Khải/ })).toHaveCount(0);
  await expect(page.getByText("1 lượt không còn đơn nghỉ.")).toBeVisible();
  await expect(page.getByRole("combobox")).toContainText("Học kỳ 2");
  await page.screenshot({ path: test.info().outputPath("tong-hop-mat-don.png"), fullPage: true });
  await page.getByRole("link", { name: "13/01/2027 (1 lượt)" }).click();
  await expect(line(page, "Thứ Tư 13/01/2027, tiết 3 buổi sáng, lớp 8A")).toContainText(
    "không còn đơn nghỉ",
  );
});

test("đơn nghỉ vừa bị người khác sửa thì không ghi đè", async ({ page }) => {
  addLeave("GV02", THU);
  await page.goto("/day-thay");
  await page.getByRole("button", { name: /^Sửa đơn nghỉ của Trần Văn Khải/ }).click();
  const dialog = page.getByRole("dialog", { name: "Sửa đơn nghỉ" });
  query("UPDATE leaves SET to_date = ?", FRI);
  await dialog.getByLabel(/Lý do/).fill("Khác");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog).toContainText("vừa được người khác cập nhật");
  expect(leaveRows()).toEqual([`GV02 ${THU} ${FRI} -`]);
});

test("hai trang cùng phân một tiết: trang sau bị từ chối và thấy lượt mới", async ({ page }) => {
  addLeave("GV03", THU);
  await page.goto(BOARD);
  const other = await page.context().newPage();
  await other.goto(BOARD);
  const first = await openLesson(page, LESSON);
  const second = await openLesson(other, LESSON);

  await first.getByRole("button", { name: `Phân ${HA}` }).click();
  await expect(line(page, LESSON)).toContainText(HA);
  await second.getByRole("button", { name: "Phân Trịnh Đình Hải" }).click();
  await expect(second.getByRole("alert")).toContainText(
    `Tiết này vừa được người khác cập nhật (đang phân ${HA}), hãy xem lại.`,
  );
  await expect(second.getByRole("listitem").filter({ hasText: HA })).toContainText("Đang phân");
  expect(assigned()).toEqual([`${THU} GV04`]);

  // Đã thấy lượt mới thì đổi được.
  await second.getByRole("button", { name: "Phân Trịnh Đình Hải" }).click();
  await expect(second).toBeHidden();
  expect(assigned()).toEqual([`${THU} GV15`]);

  // Trang đầu vẫn tưởng là người cũ: bỏ phân công cũng bị từ chối.
  const stale = await openLesson(page, LESSON);
  await stale.getByRole("button", { name: "Bỏ phân công" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Bỏ phân công" }).click();
  await expect(stale.getByRole("alert").first()).toContainText("đang phân Trịnh Đình Hải");
  expect(assigned()).toEqual([`${THU} GV15`]);
  await other.close();
});

test("ghi nhận bù cho ngày đã qua, tổng hợp tháng đúng số", async ({ page }) => {
  // GV02 vắng 4 tiết sáng thứ Hai; GV03 vắng 10 tiết thứ Năm và thứ Sáu.
  addLeave("GV02", MON, MON, "S");
  addLeave("GV03", THU, FRI);
  addSubstitution(THU, slotOf("GV03", 5, "S", 2), "GV04");
  addSubstitution(FRI, slotOf("GV03", 6, "S", 1), "GV04");
  await page.goto(`/day-thay?ngay=${MON}`);
  await expect(page.getByText("Thứ Hai 11/01/2027").first()).toBeVisible();
  const past = "Thứ Hai 11/01/2027, tiết 2 buổi sáng, lớp 9A";
  await expect(line(page, past)).toContainText("Đã qua");
  const dialog = await openLesson(page, past);
  await expect(dialog).toContainText("Ngày này đã qua. Mọi thay đổi là ghi nhận bù");
  await dialog.getByRole("button", { name: `Phân Võ Thị Bích Ngọc` }).click();
  await expect(line(page, past)).toContainText("Võ Thị Bích Ngọc");

  // Người nay đã ngừng hoạt động: ghi bù được cho ngày đã qua, không phân được cho ngày sắp tới.
  query("UPDATE staff SET active = 0 WHERE code = 'GV15'");
  const second = "Thứ Hai 11/01/2027, tiết 1 buổi sáng, lớp 9A";
  const backfill = await openLesson(page, second);
  await expect(
    backfill.getByRole("listitem").filter({ hasText: "Trịnh Đình Hải" }),
  ).toContainText("Nay đã ngừng hoạt động");
  await backfill.getByRole("button", { name: "Phân Trịnh Đình Hải" }).click();
  await expect(line(page, second)).toContainText("Trịnh Đình Hải");
  await expect(line(page, second)).not.toContainText("Cần xem lại");
  expect(
    await replay(page, assignRequest, {
      date: THU,
      slotId: slotOf("GV03", 5, "S", 3).id,
      staffId: staffId("GV15"),
      note: null,
      expected: null,
    }),
  ).toContain("Đã ngừng hoạt động");
  // Người được phân thứ Sáu xin nghỉ: lượt đó cần xem lại, chưa tính.
  addLeave("GV04", FRI, FRI, "S");

  await page.goto("/day-thay?tab=tong-hop");
  await expect(page.getByRole("heading", { name: "Tổng hợp dạy thay tháng 01/2027" })).toBeVisible();
  const numbers = async (name: string | RegExp) =>
    (await page.getByRole("row", { name }).getByRole("cell").allTextContents()).slice(1);
  // Đã dạy thay, chưa tới ngày, cần xem lại, tổng lượt, tiết vắng, vắng chưa có người.
  expect(await numbers(/^Võ Thị Bích Ngọc/)).toEqual(["1", "0", "0", "1", "0", "0"]);
  expect(await numbers(/^Trịnh Đình Hải/)).toEqual(["1", "0", "0", "1", "0", "0"]);
  // GV04 sáng thứ Sáu có 3 tiết: 2, 3 và 5.
  expect(await numbers(new RegExp(`^${HA}`))).toEqual(["0", "1", "1", "2", "3", "3"]);
  expect(await numbers(/^Trần Văn Khải/)).toEqual(["0", "0", "0", "0", "4", "2"]);
  expect(await numbers(new RegExp(`^${DUC}`))).toEqual(["0", "0", "0", "0", "10", "8"]);
  expect(await numbers(/^Tổng cộng/)).toEqual(["2", "1", "1", "4", "17", "13"]);
  await expect(page.getByText("đến hết ngày 13/01/2027")).toBeVisible();
  await expect(page.getByRole("link", { name: "Xuất Excel" })).toHaveAttribute(
    "href",
    "/api/export/day-thay?from=2027-01-01&to=2027-01-31",
  );
  await expect(page.getByRole("combobox")).toContainText("Học kỳ 2");
  await page.screenshot({ path: test.info().outputPath("tong-hop.png"), fullPage: true });
  await page.getByRole("link", { name: "Tháng sau" }).click();
  await expect(page.getByText("Không có tiết vắng hay dạy thay nào trong tháng.")).toBeVisible();
});

test("bản in đủ cột, không có lý do nghỉ", async ({ page }) => {
  addLeave("GV03", THU, FRI);
  addSubstitution(THU, slotOf("GV03", 5, "S", 2), "GV04");
  query("UPDATE substitutions SET note = 'Học ở phòng Tin'");
  // Người dạy thay tiết 3 cũng nghỉ: trên giấy chỉ còn tên kèm dấu *.
  const starred = "Thứ Năm 14/01/2027, tiết 3 buổi sáng, lớp 6B";
  addSubstitution(THU, slotOf("GV03", 5, "S", 3), "GV15");
  addLeave("GV15", THU, THU, "S");
  await page.goto(BOARD);
  await expect(line(page, LESSON)).toContainText(HA);
  // Kể cả dữ liệu ngầm gửi xuống trình duyệt cũng không có lý do.
  expect(await page.content()).not.toContain(REASON);

  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("columnheader")).toHaveText([
    "Ngày",
    "Tiết",
    "Lớp",
    "Môn",
    "Giáo viên vắng",
    "Giáo viên dạy thay",
    "Ghi chú",
  ]);
  await expect(page.getByRole("heading", { name: "Bảng phân công dạy thay" })).toBeVisible();
  await expect(page.getByText("Tuần từ 11/01/2027 đến 16/01/2027")).toBeVisible();
  await expect(line(page, LESSON)).toContainText("Học ở phòng Tin");
  const printed = { useInnerText: true };
  await expect(line(page, starred)).toContainText("Trịnh Đình Hải *", printed);
  await expect(line(page, LESSON)).not.toContainText("*", printed);
  await expect(page.locator("main")).not.toContainText(/Cần xem lại|nghỉ phép/, printed);
  await expect(page.getByText("* Có thể thay đổi, liên hệ BGH")).toBeVisible();
  await expect(page.getByRole("button")).toHaveCount(0);
  await expect(page.getByTestId("tom-tat")).toBeHidden();
  await expect(page.locator("body")).not.toContainText(REASON);
  await page.pdf({ path: test.info().outputPath("bang-in.pdf"), preferCSSPageSize: true });
  await page.emulateMedia({ media: "screen" });
  await expect(page.getByText("* Có thể thay đổi, liên hệ BGH")).toBeHidden();
});

test("tham số trên URL sai hoặc ngoài khoảng về mặc định", async ({ page }) => {
  for (const value of ["9999-12-31", "0001-01-01", "2027-02-30", "abc"]) {
    for (const key of ["ngay", "tuan"]) {
      await page.goto(`/day-thay?tab=day-thay&${key}=${value}`);
      await expect(page.getByText("Tuần từ 11/01/2027 đến 16/01/2027")).toBeVisible();
    }
    await page.goto(`/day-thay?tab=nghi-phep&tu=${value}&den=${value}&nguoi=${value}`);
    await expect(page.getByText("Đơn nghỉ từ 01/01/2027 đến 28/02/2027")).toBeVisible();
  }
  for (const value of ["9999-12", "2027-13", "x"]) {
    await page.goto(`/day-thay?tab=tong-hop&thang=${value}`);
    await expect(page.getByRole("heading", { name: /tháng 01\/2027/ })).toBeVisible();
  }
  await page.goto("/day-thay?tab=khong-co&tab=x&ngay=1&ngay=2");
  await expect(page.getByRole("heading", { name: "Bảng phân công dạy thay" })).toBeVisible();
  await page.goto("/day-thay?tab=nghi-phep&tu=2027-03-01&den=2027-01-01");
  await expect(page.getByText("Đơn nghỉ từ 01/01/2027 đến 01/03/2027")).toBeVisible();
});

test("giáo viên bị chặn ở trang và ở action", async ({ page }) => {
  addLeave("GV03", THU);
  await loginAs(page, "dutyTeacher");
  for (const path of ["/day-thay", BOARD, "/day-thay?tab=tong-hop"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Bạn không có quyền" })).toBeVisible();
  }
  const denied = "Chức năng này chỉ dành cho Ban giám hiệu.";
  expect(
    await replay(page, assignRequest, {
      date: THU,
      slotId: slotOf("GV03", 5, "S", 2).id,
      staffId: staffId("GV04"),
      note: null,
      expected: null,
    }),
  ).toContain(denied);
  expect(
    await replay(page, saveLeaveRequest, {
      id: null,
      expected: null,
      staffId: staffId("GV05"),
      fromDate: THU,
      toDate: THU,
      session: null,
      reason: null,
    }),
  ).toContain(denied);
  expect(assigned()).toEqual([]);
  expect(leaveRows()).toHaveLength(1);
});
