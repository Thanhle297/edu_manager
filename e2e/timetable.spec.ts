import Database from "better-sqlite3";
import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { loginAs } from "./helpers/auth";
import { resetData } from "./helpers/data";

// Các test dùng chung dữ liệu nên chạy theo thứ tự. Hôm nay là thứ Tư 13/01/2027.
test.describe.configure({ mode: "serial" });
test.beforeAll(resetData);

const PATH = "/thoi-khoa-bieu";
const SEEDED = "TKB số 1 học kỳ 2";
const CHANGED = "vừa được người khác thay đổi";

interface Slot {
  id: number;
  assignment_id: number;
  class_id: number;
  staff_id: number;
  weekday: number;
  session: "S" | "C";
  period: number;
}
type Cell = Pick<Slot, "weekday" | "session" | "period">;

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

const versionId = (name: string) =>
  query<{ id: number }>("SELECT id FROM timetable_versions WHERE name = ?", name)[0].id;
const classId = (name: string) =>
  query<{ id: number }>("SELECT id FROM classes WHERE name = ?", name)[0].id;
const slotsOf = (version: number) =>
  query<Slot>("SELECT * FROM timetable_slots WHERE version_id = ? ORDER BY id", version);
const key = (cell: Cell) => `${cell.weekday}-${cell.session}-${cell.period}`;
const contentOf = (version: number) =>
  slotsOf(version)
    .map((slot) => `${slot.assignment_id}/${slot.class_id}/${slot.staff_id}@${key(slot)}`)
    .sort();
const cellOf = ({ weekday, session, period }: Cell) => ({ weekday, session, period });
const lessonOf = (slot: Slot) => ({ assignmentId: slot.assignment_id, cell: cellOf(slot) });

/** Tên GV và môn của một phân công, để tìm nút trong khay. */
const lessonName = (assignmentId: number) =>
  query<{ subject: string; teacher: string }>(
    `SELECT s.name AS subject, p.full_name AS teacher FROM teaching_assignments a
     JOIN subjects s ON s.id = a.subject_id JOIN staff p ON p.id = a.staff_id WHERE a.id = ?`,
    assignmentId,
  )[0];

const gridCell = (page: Page, scopeId: number, cell: Cell) =>
  page.locator(`button[data-cell="${scopeId}|${key(cell)}"]`);
const trayItem = (page: Page, assignmentId: number) => {
  const { subject, teacher } = lessonName(assignmentId);
  return page
    .getByRole("region", { name: "Tiết còn lại" })
    .getByRole("button", { name: new RegExp(`^${subject}.*${teacher}`) });
};
const status = (page: Page) => page.getByRole("region", { name: "Bản đang xem" }).getByRole("status");
/** Đợi mọi thao tác đã được máy chủ trả lời. */
const settled = (page: Page) => expect(page.getByText("Đang lưu...")).toHaveCount(0);

const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });

/** Tiêu điểm phải ở lại sau khi trang nhận xong dữ liệu mới, chứ không chỉ thoáng qua. */
async function expectFocusStays(page: Page, target: Locator) {
  await expect(target).toBeFocused();
  await page.waitForLoadState("networkidle");
  await expect(target).toBeFocused();
}

async function duplicate(page: Page, source: string, name: string, date: string) {
  await page.goto(`${PATH}?ban=${versionId(source)}`);
  await page.getByRole("button", { name: "Nhân bản" }).click();
  const dialog = page.getByRole("dialog", { name: `Nhân bản "${source}"` });
  await dialog.getByLabel("Tên bản").fill(name);
  await dialog.getByLabel("Áp dụng từ ngày").fill(date);
  await dialog.getByRole("button", { name: "Nhân bản" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  return versionId(name);
}

const isAction = (request: Request) => "next-action" in request.headers();

/** Bấm rồi giữ lại yêu cầu Server Action vừa gửi, để gọi lại với dữ liệu khác. */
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

const SATURDAY: Cell = { weekday: 7, session: "S", period: 1 };

/** Hai tiết của lớp đổi chỗ được cho nhau, khác giáo viên. */
function swappable(slots: Slot[], ofClass: number): [Slot, Slot] {
  const busy = (staff: number, cell: Cell, ignore: Slot[]) =>
    slots.some((slot) => slot.staff_id === staff && key(slot) === key(cell) && !ignore.includes(slot));
  const own = slots.filter((slot) => slot.class_id === ofClass);
  for (const first of own) {
    for (const second of own) {
      if (first.staff_id === second.staff_id) continue;
      const pair = [first, second];
      if (!busy(first.staff_id, second, pair) && !busy(second.staff_id, first, pair)) {
        return [first, second];
      }
    }
  }
  throw new Error("Không có cặp tiết đổi chỗ được.");
}

let changeRequest: Request;
let publishRequest: Request;
let updateRequest: Request;
let deleteRequest: Request;

test("nhân bản rồi gỡ, xếp, chuyển, đổi chỗ, hoàn tác", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto(PATH);
  const row = page.getByRole("row", { name: new RegExp(SEEDED) });
  await expect(row).toContainText("11/01/2027");
  await expect(row).toContainText("Đang áp dụng");
  await expect(row).toContainText("Đủ tiết");
  // Bản đã công bố chỉ xem: không có ô nào bấm được.
  await expect(page.getByRole("table", { name: "Thời khóa biểu lớp 6A" })).toBeVisible();
  await expect(page.locator("button[data-cell]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Công bố" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Xóa bản nháp" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("da-cong-bo.png"), fullPage: true });

  const draft = await duplicate(page, SEEDED, "Nháp A", "2027-01-18");
  await expect(page).toHaveURL(new RegExp(`ban=${draft}`));
  const before = contentOf(draft);
  expect(before).toEqual(contentOf(versionId(SEEDED)));

  const ofClass = classId("6A");
  await page.getByRole("link", { name: "6A", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`lop=${ofClass}`));
  const [first, second] = swappable(slotsOf(draft), ofClass);

  // Gỡ: tiết trở về khay, tiêu điểm ở lại ô vừa gỡ.
  await gridCell(page, ofClass, first).click();
  await expect(gridCell(page, ofClass, first)).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: test.info().outputPath("dang-chon.png"), fullPage: true });
  changeRequest = await capture(page, '"remove"', () =>
    page.getByRole("button", { name: "Gỡ ra" }).click(),
  );
  await expect(gridCell(page, ofClass, first)).toHaveAccessibleName(/trống/);
  await expect(gridCell(page, ofClass, first)).toBeFocused();
  await expect(trayItem(page, first.assignment_id)).toContainText("còn 1/");
  await settled(page);
  expect(slotsOf(draft)).toHaveLength(before.length - 1);
  await expect(page.getByRole("row", { name: /Nháp A/ })).toContainText("Thiếu 1");

  // Xếp lại từ khay.
  await trayItem(page, first.assignment_id).click();
  await expect(gridCell(page, ofClass, first)).toHaveAttribute("data-state", "open");
  await page.screenshot({ path: test.info().outputPath("dang-xep.png"), fullPage: true });
  await gridCell(page, ofClass, first).click();
  await expect(status(page)).toContainText("Đã xếp");
  await expect(page.getByText("Đã xếp đủ tiết.")).toBeVisible();
  await settled(page);
  expect(contentOf(draft)).toEqual(before);

  // Chuyển sang ô trống rồi hoàn tác.
  await gridCell(page, ofClass, first).click();
  await gridCell(page, ofClass, SATURDAY).click();
  await expect(gridCell(page, ofClass, SATURDAY)).not.toHaveAccessibleName(/trống/);
  await settled(page);
  expect(contentOf(draft)).toContain(
    `${first.assignment_id}/${ofClass}/${first.staff_id}@${key(SATURDAY)}`,
  );
  await page.getByRole("button", { name: "Hoàn tác" }).click();
  await expect(status(page)).toContainText("Đã hoàn tác");
  await settled(page);
  expect(contentOf(draft)).toEqual(before);

  // Đổi chỗ rồi hoàn tác.
  await gridCell(page, ofClass, first).click();
  await expect(gridCell(page, ofClass, second)).toHaveAttribute("data-state", "swap");
  await gridCell(page, ofClass, second).click();
  await expect(status(page)).toContainText("Đã đổi chỗ");
  await settled(page);
  const swapped = contentOf(draft);
  expect(swapped).toHaveLength(before.length);
  expect(swapped).toContain(`${second.assignment_id}/${ofClass}/${second.staff_id}@${key(first)}`);
  expect(swapped).toContain(`${first.assignment_id}/${ofClass}/${first.staff_id}@${key(second)}`);
  await page.getByRole("button", { name: "Hoàn tác" }).click();
  await settled(page);
  expect(contentOf(draft)).toEqual(before);

  // Hoàn tác tiếp hai bước đầu: gỡ lại rồi xếp lại.
  await page.getByRole("button", { name: "Hoàn tác" }).click();
  await expect(gridCell(page, ofClass, first)).toHaveAccessibleName(/trống/);
  await page.getByRole("button", { name: "Hoàn tác" }).click();
  await settled(page);
  await expect(page.getByRole("button", { name: "Hoàn tác" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  expect(contentOf(draft)).toEqual(before);
});

test("trùng giáo viên bị chặn ở giao diện, nêu lý do khi trỏ, chạm, có tiêu điểm và khi gọi thẳng action", async ({
  page,
}) => {
  const draft = versionId("Nháp A");
  const slots = slotsOf(draft);
  const free = (ofClass: number, cell: Cell) =>
    !slots.some((slot) => slot.class_id === ofClass && key(slot) === key(cell));
  // GV đang dạy lớp khác vào giờ mà lớp mình trống.
  const [mine, other] = slots
    .flatMap((a) => slots.map((b) => [a, b] as const))
    .find(([a, b]) => a.staff_id === b.staff_id && a.class_id !== b.class_id && free(a.class_id, b))!;
  const { teacher } = lessonName(mine.assignment_id);

  await loginAs(page, "admin");
  await page.goto(`${PATH}?ban=${draft}&xem=lop&lop=${mine.class_id}`);
  const target = gridCell(page, mine.class_id, other);
  const tip = page.getByRole("tooltip");
  await gridCell(page, mine.class_id, mine).click();
  await expect(target).toHaveAttribute("aria-disabled", "true");
  await expect(target).toHaveAccessibleName(new RegExp(`Không xếp được: ${teacher} đang dạy lớp`));

  await target.hover();
  await expect(tip).toContainText(`${teacher} đang dạy lớp`);
  await page.screenshot({ path: test.info().outputPath("ly-do.png") });
  await page.getByRole("heading", { name: "Nháp A" }).hover();
  await expect(tip).toHaveCount(0);
  await target.focus();
  await expect(tip).toContainText(`${teacher} đang dạy lớp`);
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);

  // Bấm vào ô bị chặn không ghi gì, chỉ hiện lý do.
  await gridCell(page, mine.class_id, mine).click();
  // `force`: Playwright không tự bấm vào phần tử có `aria-disabled`, người dùng thật thì bấm được.
  await target.click({ force: true });
  await expect(tip).toContainText("đang dạy lớp");
  await expect(gridCell(page, mine.class_id, mine)).toHaveAttribute("aria-pressed", "true");
  expect(slotsOf(draft)).toEqual(slots);

  const text = await replay(page, changeRequest, {
    versionId: draft,
    change: { kind: "move", lesson: lessonOf(mine), to: cellOf(other) },
  });
  expect(text).toContain(`${teacher} đang dạy lớp`);
  expect(slotsOf(draft)).toEqual(slots);
});

test("chạm vào ô bị chặn trên điện thoại cũng hiện lý do", async ({ browser }) => {
  const draft = versionId("Nháp A");
  const [slot] = slotsOf(draft);
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true });
  const page = await context.newPage();
  await loginAs(page, "admin");
  await page.goto(`${PATH}?ban=${draft}&xem=lop&lop=${slot.class_id}`);
  await gridCell(page, slot.class_id, slot).tap();
  const blocked = page.locator('button[data-state="blocked"]').first();
  await blocked.tap({ force: true });
  await expect(page.getByRole("tooltip")).toHaveText((await blocked.getAttribute("data-reason"))!);
  await page.screenshot({ path: test.info().outputPath("dien-thoai.png") });
  await context.close();
});

test("xếp hoàn toàn bằng bàn phím", async ({ page }) => {
  const draft = versionId("Nháp A");
  const before = contentOf(draft);
  const ofClass = classId("6A");
  // Tiết ở dòng đầu, để biết trước đường đi bằng phím mũi tên.
  const slot = slotsOf(draft).find(
    (item) => item.class_id === ofClass && item.weekday === 3 && item.session === "S" && item.period === 1,
  )!;
  await loginAs(page, "admin");
  await page.goto(`${PATH}?ban=${draft}&xem=lop&lop=${ofClass}`);
  const at = (cell: Partial<Cell>) => gridCell(page, ofClass, { ...cellOf(slot), ...cell });

  // Lưới là một điểm dừng Tab: từ nút Hoàn tác, Tab một lần là vào lưới (khay đang trống).
  await expect(page.getByText("Đã xếp đủ tiết.")).toBeVisible();
  // Nút này chỉ mở khóa khi trang đã chạy được JavaScript.
  await expect(page.getByRole("button", { name: "Nhân bản" })).toBeEnabled();
  await page.getByRole("button", { name: "Hoàn tác" }).focus();
  await page.keyboard.press("Tab");
  await expect(at({ weekday: 2 })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(at({})).toBeFocused();

  // Chọn, gỡ bằng phím Delete.
  await page.keyboard.press("Enter");
  await expect(at({})).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Delete");
  await expect(at({})).toHaveAccessibleName(/trống/);
  await expect(at({})).toBeFocused();
  await settled(page);

  // Về khay chọn lại phân công đó, rồi vào lưới và xếp vào thứ Bảy.
  await page.keyboard.press("Shift+Tab");
  await expect(trayItem(page, slot.assignment_id)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(trayItem(page, slot.assignment_id)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Tab");
  for (let step = 0; step < 4; step += 1) await page.keyboard.press("ArrowRight");
  await expect(at({ weekday: 7 })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(at({ weekday: 7 })).not.toHaveAccessibleName(/trống/);
  await settled(page);
  expect(contentOf(draft)).not.toEqual(before);

  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await settled(page);
  expect(contentOf(draft)).toEqual(before);
});

test("bản đã công bố không sửa được bằng cách gọi thẳng action", async ({ page }) => {
  const published = versionId(SEEDED);
  const draft = versionId("Nháp A");
  await loginAs(page, "admin");
  await page.goto(`${PATH}?ban=${draft}`);

  await page.getByRole("button", { name: "Sửa tên, ngày" }).click();
  const dialog = page.getByRole("dialog", { name: "Sửa tên và ngày hiệu lực" });
  await dialog.getByLabel("Áp dụng từ ngày").fill("2027-06-30");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog).toContainText("Ngày hiệu lực phải nằm trong học kỳ");
  await dialog.getByLabel("Áp dụng từ ngày").fill("2027-01-25");
  updateRequest = await capture(page, "2027-01-25", () =>
    dialog.getByRole("button", { name: "Lưu" }).click(),
  );
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Nháp A/ })).toContainText("25/01/2027");

  const before = slotsOf(published);
  const row = query("SELECT * FROM timetable_versions WHERE id = ?", published);
  const lesson = lessonOf(before[0]);
  const refused = "Bản đã công bố chỉ xem được";
  for (const change of [
    { kind: "remove", lesson },
    { kind: "move", lesson, to: SATURDAY },
    { kind: "place", lesson: { ...lesson, cell: SATURDAY } },
  ]) {
    expect(await replay(page, changeRequest, { versionId: published, change })).toContain(refused);
  }
  expect(
    await replay(page, updateRequest, {
      id: published,
      name: "Đổi tên",
      effectiveFrom: "2027-02-01",
      expected: { name: SEEDED, effectiveFrom: "2027-01-11" },
    }),
  ).toContain(refused);
  expect(slotsOf(published)).toEqual(before);
  expect(query("SELECT * FROM timetable_versions WHERE id = ?", published)).toEqual(row);
});

test("hai trang cùng sửa một ô: trang sau nhận thông báo và thấy dữ liệu mới", async ({
  page,
  context,
}) => {
  const draft = versionId("Nháp A");
  const ofClass = classId("6A");
  const [first] = swappable(slotsOf(draft), ofClass);
  await loginAs(page, "admin");
  const url = `${PATH}?ban=${draft}&xem=lop&lop=${ofClass}`;
  await page.goto(url);
  const late = await context.newPage();
  await late.goto(url);

  await gridCell(page, ofClass, first).click();
  await gridCell(page, ofClass, SATURDAY).click();
  await settled(page);
  const after = contentOf(draft);

  await gridCell(late, ofClass, first).click();
  await late.getByRole("button", { name: "Gỡ ra" }).click();
  await expect(late.locator("[data-sonner-toast]")).toContainText(CHANGED);
  await expect(gridCell(late, ofClass, SATURDAY)).not.toHaveAccessibleName(/trống/);
  await expect(gridCell(late, ofClass, first)).toHaveAccessibleName(/trống/);
  await expect(late.getByRole("button", { name: "Hoàn tác" })).toHaveAttribute("aria-disabled", "true");
  expect(contentOf(draft)).toEqual(after);
  await late.close();

  await page.getByRole("button", { name: "Hoàn tác" }).click();
  await settled(page);
});

test("xem theo GV và toàn trường, URL giữ chế độ xem, in A4 ngang", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto(PATH);
  await page.getByRole("link", { name: "Theo giáo viên" }).click();
  await expect(page).toHaveURL(/xem=gv/);
  await page.getByRole("combobox", { name: "Chọn giáo viên" }).click();
  await page.getByRole("option", { name: "Lê Minh Đức" }).click();
  await expect(page.getByRole("table", { name: "Thời khóa biểu giáo viên Lê Minh Đức" })).toBeVisible();
  const [{ id: staff }] = query<{ id: number }>("SELECT id FROM staff WHERE code = 'GV03'");
  await expect(page).toHaveURL(new RegExp(`gv=${staff}`));
  await expect(page.getByRole("link", { name: "Xuất Excel" })).toHaveAttribute(
    "href",
    `/api/export/thoi-khoa-bieu?versionId=${versionId(SEEDED)}&view=gv`,
  );
  // GV03 dạy 24 tiết.
  await expect(page.locator("[data-cell]", { hasText: "Toán" })).toHaveCount(24);
  await page.reload();
  await expect(page.getByRole("table", { name: "Thời khóa biểu giáo viên Lê Minh Đức" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("theo-gv.png"), fullPage: true });

  await page.getByRole("link", { name: "Toàn trường" }).click();
  await expect(page).toHaveURL(/xem=truong/);
  await expect(page.getByRole("columnheader", { name: "9B" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Xuất Excel" })).toHaveAttribute("href", /view=lop$/);
  await page.screenshot({ path: test.info().outputPath("toan-truong.png"), fullPage: true });

  for (const mode of ["lop", "gv", "truong"]) {
    await page.goto(`${PATH}?xem=${mode}&gv=${staff}`);
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("navigation", { name: "Menu quản trị" })).toBeHidden();
    await expect(page.getByRole("link", { name: "Xuất Excel" })).toBeHidden();
    await page.pdf({ path: test.info().outputPath(`in-${mode}.pdf`), preferCSSPageSize: true });
    await page.emulateMedia({ media: "screen" });
  }
});

test("lưới toàn trường của bản nháp: chọn, đổi chỗ và hoàn tác", async ({ page }) => {
  const draft = versionId("Nháp A");
  const before = contentOf(draft);
  const ofClass = classId("8A");
  const [first, second] = swappable(slotsOf(draft), ofClass);
  await loginAs(page, "admin");
  await page.goto(`${PATH}?ban=${draft}&xem=truong`);
  await gridCell(page, ofClass, first).click();
  // Chỉ cột của lớp đang chọn được đánh dấu.
  await expect(page.locator(`button[data-cell^="${classId("6A")}|"]:not([data-state="idle"])`)).toHaveCount(0);
  await gridCell(page, ofClass, second).click();
  await expect(status(page)).toContainText("Đã đổi chỗ");
  await settled(page);
  expect(contentOf(draft)).not.toEqual(before);
  await page.getByRole("button", { name: "Hoàn tác" }).click();
  await settled(page);
  expect(contentOf(draft)).toEqual(before);
});

/** Ghi một lượt dạy thay cho một tiết của bản đang áp dụng. */
function substitute(slot: Slot, date: string) {
  const slots = slotsOf(versionId(SEEDED));
  const busy = new Set(slots.filter((item) => key(item) === key(slot)).map((item) => item.staff_id));
  const helper = slots.find((item) => !busy.has(item.staff_id))!.staff_id;
  query(
    "INSERT INTO substitutions (date, slot_id, session, period, absent_staff_id, substitute_staff_id) VALUES (?, ?, ?, ?, ?, ?)",
    date,
    slot.id,
    slot.session,
    slot.period,
    slot.staff_id,
    helper,
  );
}

test("công bố: hỏi lại khi còn thiếu tiết, chuyển và xóa đúng các lượt dạy thay", async ({ page }) => {
  await loginAs(page, "admin");
  const draft = await duplicate(page, SEEDED, "Nháp B", "2027-01-18");
  const source = slotsOf(versionId(SEEDED));
  const ofClass = classId("6B");
  const kept = source.find((slot) => slot.weekday === 2 && slot.class_id === ofClass)!;
  const lost = source.find((slot) => slot.weekday === 5 && slot.class_id === ofClass)!;
  substitute(kept, "2027-01-18");
  substitute(lost, "2027-01-21");

  await page.goto(`${PATH}?ban=${draft}&xem=lop&lop=${ofClass}`);
  await gridCell(page, ofClass, lost).click();
  await page.getByRole("button", { name: "Gỡ ra" }).click();

  // Mở ngay khi bước gỡ còn đang lưu: hộp thoại tự chờ rồi mới tính hệ quả.
  const open = page.getByRole("button", { name: "Công bố", exact: true });
  await open.click();
  const dialog = page.getByRole("dialog", { name: 'Công bố "Nháp B"' });
  await expect(dialog).toContainText("Còn tiết chưa xếp:");
  await expect(dialog).toContainText("còn 1 tiết chưa xếp");
  await expect(dialog).toContainText("1 lượt dạy thay được giữ và chuyển sang bản mới");
  await expect(dialog).toContainText("1 lượt dạy thay không còn tiết tương ứng");
  const { teacher } = lessonName(lost.assignment_id);
  await expect(dialog).toContainText(new RegExp(`21/01/2027, tiết ${lost.period} .*lớp 6B: ${teacher} nghỉ`));
  await page.screenshot({ path: test.info().outputPath("cong-bo.png") });

  // Đóng lại thì chưa có gì thay đổi.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  expect(query("SELECT status FROM timetable_versions WHERE id = ?", draft)).toEqual([{ status: "draft" }]);
  expect(query("SELECT id FROM substitutions")).toHaveLength(2);

  await open.click();
  publishRequest = await capture(page, "Còn tiết chưa xếp", () =>
    dialog.getByRole("button", { name: "Công bố" }).click(),
  );
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Nháp B/ })).toContainText("Đã công bố");
  await expect(page.locator("button[data-cell]")).toHaveCount(0);
  await expectFocusStays(page, heading(page, "Nháp B"));

  const target = slotsOf(draft).find(
    (slot) => slot.class_id === ofClass && key(slot) === key(kept),
  )!;
  expect(query("SELECT date, slot_id FROM substitutions")).toEqual([
    { date: "2027-01-18", slot_id: target.id },
  ]);
});

test("công bố trùng ngày hỏi lại, thu hồi khi chưa có dạy thay, xóa bản nháp", async ({ page }) => {
  await loginAs(page, "admin");
  // Nháp B đang có dạy thay nên không thu hồi được.
  await page.goto(`${PATH}?ban=${versionId("Nháp B")}`);
  await page.getByRole("button", { name: "Thu hồi công bố" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Thu hồi" }).click();
  await expect(page.getByText("đã có lượt dạy thay nên không thu hồi được")).toBeVisible();
  // Không thu hồi được thì đóng hộp thoại là về lại nút đã bấm.
  await page.getByRole("alertdialog").getByRole("button", { name: "Hủy" }).click();
  await expect(page.getByRole("button", { name: "Thu hồi công bố" })).toBeFocused();

  // Nháp A tạo trước Nháp B, nay đặt cùng ngày thì vẫn phải thay thế được.
  query("UPDATE timetable_versions SET effective_from = '2027-01-18' WHERE name = 'Nháp A'");
  query("DELETE FROM substitutions");
  await page.goto(`${PATH}?ban=${versionId("Nháp A")}`);
  await page.getByRole("button", { name: "Công bố", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: 'Công bố "Nháp A"' });
  await expect(dialog).toContainText('Đã có "Nháp B" áp dụng cùng ngày. Bản mới sẽ thay thế.');
  await dialog.getByRole("button", { name: "Công bố" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Nháp A/ })).toContainText("Đã công bố");
  await expect(page.getByRole("row", { name: /Nháp B/ })).toContainText("Đã bị thay thế");
  await expect(page).toHaveURL(new RegExp(`ban=${versionId("Nháp A")}`));
  expect(versionId("Nháp A")).toBeGreaterThan(versionId("Nháp B"));
  await expectFocusStays(page, heading(page, "Nháp A"));

  await page.getByRole("button", { name: "Thu hồi công bố" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Thu hồi" }).click();
  await expect(page.getByRole("row", { name: /Nháp A/ })).toContainText("Bản nháp");
  await expect(page.locator("button[data-cell]").first()).toBeVisible();
  await expectFocusStays(page, heading(page, "Nháp A"));

  const removed = versionId("Nháp A");
  await page.getByRole("button", { name: "Xóa bản nháp" }).click();
  deleteRequest = await capture(page, "expected", () =>
    page.getByRole("alertdialog").getByRole("button", { name: "Xóa" }).click(),
  );
  await expect(page.getByRole("row", { name: /Nháp A/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: SEEDED })).toBeVisible();
  await expectFocusStays(page, heading(page, SEEDED));
  expect(slotsOf(removed)).toHaveLength(0);
});

test("xóa bản duy nhất của học kỳ: tiêu điểm về nút tạo bản", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto(PATH);
  // Học kỳ 1 chưa có bản nào.
  await page.getByRole("combobox", { name: "Học kỳ" }).click();
  await page.getByRole("option", { name: /Học kỳ 1/ }).click();
  await expect(page.getByText("Học kỳ này chưa có bản thời khóa biểu nào")).toBeVisible();
  const create = page.getByRole("button", { name: "Tạo bản trống" });
  await create.click();
  const dialog = page.getByRole("dialog", { name: "Tạo bản trống" });
  await dialog.getByLabel("Tên bản").fill("Bản duy nhất");
  await dialog.getByRole("button", { name: "Tạo" }).click();
  await expect(heading(page, "Bản duy nhất")).toBeVisible();
  await expectFocusStays(page, create);
  await page.getByRole("button", { name: "Xóa bản nháp" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Xóa" }).click();
  await expect(page.getByText("Học kỳ này chưa có bản thời khóa biểu nào")).toBeVisible();
  await expectFocusStays(page, create);
});

test("bỏ chọn: tiêu điểm về mục vừa chọn, không rơi về đầu trang", async ({ page }) => {
  await loginAs(page, "admin");
  const draft = await duplicate(page, SEEDED, "Nháp tiêu điểm", "2027-02-01");
  const ofClass = classId("6A");
  const own = slotsOf(draft).filter((slot) => slot.class_id === ofClass);
  const [first, second] = own;
  await page.goto(`${PATH}?ban=${draft}&xem=lop&lop=${ofClass}`);
  const cancel = page.getByRole("button", { name: "Bỏ chọn" });

  // Tiết đã xếp: bằng nút, bằng Enter và bằng Esc khi tiêu điểm đang ở nút.
  for (const press of [
    () => cancel.click(),
    () => cancel.press("Enter"),
    () => cancel.press("Escape"),
    () => page.getByRole("button", { name: "Gỡ ra" }).press("Escape"),
  ]) {
    await gridCell(page, ofClass, first).click();
    await expect(gridCell(page, ofClass, first)).toHaveAttribute("aria-pressed", "true");
    await press();
    await expect(cancel).toHaveCount(0);
    await expect(gridCell(page, ofClass, first)).toBeFocused();
  }
  // Esc khi tiêu điểm đang ở ô khác thì để yên ở ô đó.
  await gridCell(page, ofClass, first).click();
  await gridCell(page, ofClass, second).press("Escape");
  await expect(cancel).toHaveCount(0);
  await expect(gridCell(page, ofClass, second)).toBeFocused();

  // Phân công ở khay.
  await gridCell(page, ofClass, first).click();
  await page.getByRole("button", { name: "Gỡ ra" }).click();
  await settled(page);
  const item = trayItem(page, first.assignment_id);
  await item.click();
  await cancel.press("Enter");
  await expect(item).toHaveAttribute("aria-pressed", "false");
  await expect(item).toBeFocused();

  // Chọn ở khay rồi sang lưới toàn trường (không có khay) thì về ô nhận Tab của lưới.
  await item.click();
  await page.getByRole("link", { name: "Toàn trường" }).click();
  await expect(page.getByRole("grid", { name: "Thời khóa biểu toàn trường" })).toBeVisible();
  await cancel.click();
  await expect(cancel).toHaveCount(0);
  await expect(page.locator('button[data-cell][tabindex="0"]')).toBeFocused();

  // Ctrl+Z khi tiêu điểm đang ở nút sắp biến mất.
  await page.getByRole("link", { name: "Theo lớp" }).click();
  await gridCell(page, ofClass, second).click();
  await cancel.press("Control+z");
  await expect(cancel).toHaveCount(0);
  await settled(page);
  await expect(gridCell(page, ofClass, second)).toBeFocused();
  query("DELETE FROM timetable_versions WHERE id = ?", draft);
});

test("công bố làm mất lượt dạy thay đã diễn ra thì bị từ chối; dùng ngày được gợi ý thì được", async ({
  page,
}) => {
  await loginAs(page, "admin");
  const draft = await duplicate(page, SEEDED, "Nháp ngày đã qua", "2027-01-11");
  const ofClass = classId("7A");
  const taught = slotsOf(versionId(SEEDED)).find(
    (slot) => slot.class_id === ofClass && slot.weekday === 3,
  )!;
  substitute(taught, "2027-01-12");
  await page.goto(`${PATH}?ban=${draft}&xem=lop&lop=${ofClass}`);
  await gridCell(page, ofClass, taught).click();
  await page.getByRole("button", { name: "Gỡ ra" }).click();
  await settled(page);

  const open = page.getByRole("button", { name: "Công bố", exact: true });
  await open.click();
  const refused = page.getByRole("dialog", { name: "Chưa công bố được" });
  await expect(refused).toContainText("1 lượt dạy thay đã diễn ra không còn tiết tương ứng");
  await expect(refused).toContainText(`12/01/2027, tiết ${taught.period}`);
  await expect(refused).toContainText("Ngày hiệu lực sớm nhất dùng được là 13/01/2027");
  await expect(refused.getByRole("button", { name: "Công bố" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("mat-luot-da-day.png") });
  await refused.getByRole("button", { name: "Đóng" }).first().click();
  await expect(open).toBeFocused();
  expect(query("SELECT slot_id FROM substitutions")).toEqual([{ slot_id: taught.id }]);

  await page.getByRole("button", { name: "Sửa tên, ngày" }).click();
  const form = page.getByRole("dialog", { name: "Sửa tên và ngày hiệu lực" });
  await form.getByLabel("Áp dụng từ ngày").fill("2027-01-13");
  await form.getByRole("button", { name: "Lưu" }).click();
  await expect(form).toHaveCount(0);
  await open.click();
  const dialog = page.getByRole("dialog", { name: 'Công bố "Nháp ngày đã qua"' });
  await expect(dialog.getByRole("button", { name: "Công bố" })).toBeEnabled();
  await expect(dialog).not.toContainText("lượt dạy thay");
  await dialog.getByRole("button", { name: "Hủy" }).click();
  query("DELETE FROM substitutions");
  query("DELETE FROM timetable_versions WHERE id = ?", draft);
});

test("công bố: nêu tiết mới rơi vào ngày giáo viên nghỉ", async ({ page }) => {
  await loginAs(page, "admin");
  const draft = await duplicate(page, SEEDED, "Nháp có người nghỉ", "2027-01-18");
  const slots = slotsOf(draft);
  // Thứ Bảy cả trường không có tiết, nên chuyển tiết nào sang đó cũng được.
  const [slot] = slots;
  query(
    "INSERT INTO leaves (staff_id, from_date, to_date) VALUES (?, '2027-01-18', '2027-01-23')",
    slot.staff_id,
  );
  await page.goto(`${PATH}?ban=${draft}&xem=lop&lop=${slot.class_id}`);
  await gridCell(page, slot.class_id, slot).click();
  await gridCell(page, slot.class_id, SATURDAY).click();
  await settled(page);
  await page.getByRole("button", { name: "Công bố", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: 'Công bố "Nháp có người nghỉ"' });
  await expect(dialog).toContainText(
    /\n1 tiết mới rơi vào lúc giáo viên nghỉ mà chưa có người dạy thay/,
  );
  await expect(dialog).toContainText(
    new RegExp(`- 23/01/2027, tiết 1 buổi sáng, lớp \\w+: ${lessonName(slot.assignment_id).teacher} nghỉ`),
  );
  await page.screenshot({ path: test.info().outputPath("tiet-moi-vao-ngay-nghi.png") });
  await dialog.getByRole("button", { name: "Hủy" }).click();
  query("DELETE FROM leaves");
  query("DELETE FROM timetable_versions WHERE id = ?", draft);
});

test("tạo bản trống, xếp vài tiết liền nhau từ khay", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto(PATH);
  await page.getByRole("button", { name: "Tạo bản trống" }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo bản trống" });
  await dialog.getByLabel("Tên bản").fill("Bản trống");
  await dialog.getByRole("button", { name: "Tạo" }).click();
  await expect(page.getByRole("heading", { name: "Bản trống", exact: true })).toBeVisible();
  const draft = versionId("Bản trống");
  // Bốn lớp khối 6-7 mỗi lớp 29 tiết, bốn lớp khối 8-9 mỗi lớp 30 tiết.
  await expect(page.getByRole("row", { name: /Bản trống/ })).toContainText("Thiếu 236");

  const ofClass = classId("6A");
  const [{ id: assignment }] = query<{ id: number }>(
    `SELECT a.id FROM teaching_assignments a JOIN subjects s ON s.id = a.subject_id
     WHERE a.class_id = ? AND s.code = 'TOAN'`,
    ofClass,
  );
  await trayItem(page, assignment).click();
  // Bấm liên tiếp không chờ máy chủ; phân công 4 tiết nên sau tiết thứ tư khay bỏ chọn.
  for (const weekday of [2, 3, 4, 5]) {
    await gridCell(page, ofClass, { weekday, session: "S", period: 2 }).click();
  }
  await expect(trayItem(page, assignment)).toHaveCount(0);
  await expect(page.locator('button[data-state="blocked"]')).toHaveCount(0);
  await settled(page);
  expect(slotsOf(draft).map((slot) => slot.weekday)).toEqual([2, 3, 4, 5]);
  await expect(page.getByRole("row", { name: /Bản trống/ })).toContainText("Thiếu 232");
  await page.screenshot({ path: test.info().outputPath("ban-trong.png"), fullPage: true });
});

test("phân công hết hiệu lực: đánh dấu tiết, không công bố được; kết thúc giữa chừng thì cảnh báo riêng", async ({
  page,
}) => {
  const ofClass = classId("6A");
  const [{ id: assignment }] = query<{ id: number }>(
    `SELECT a.id FROM teaching_assignments a JOIN subjects s ON s.id = a.subject_id
     WHERE a.class_id = ? AND s.code = 'TOAN'`,
    ofClass,
  );
  const setEnd = (date: string | null) =>
    query("UPDATE teaching_assignments SET to_date = ? WHERE id = ?", date, assignment);
  await loginAs(page, "admin");
  const draft = await duplicate(page, SEEDED, "Đổi giáo viên", "2027-02-22");
  const lessons = slotsOf(draft).filter((slot) => slot.assignment_id === assignment);
  expect(lessons).toHaveLength(4);

  setEnd("2027-01-31");
  const url = `${PATH}?ban=${draft}&xem=lop&lop=${ofClass}`;
  await page.goto(url);
  await expect(page.locator("button[data-cell]", { hasText: "Hết hiệu lực" })).toHaveCount(4);
  for (const lesson of lessons) {
    await expect(gridCell(page, ofClass, lesson)).toHaveAccessibleName(/phân công hết hiệu lực/);
  }
  // Không còn phải xếp nên không nằm trong khay và không tính là thiếu tiết.
  await expect(trayItem(page, assignment)).toHaveCount(0);
  const row = page.getByRole("row", { name: /Đổi giáo viên/ });
  await expect(row).toContainText("Đủ tiết");
  await expect(page.getByText("1 lỗi phải sửa trước khi công bố")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("het-hieu-luc.png"), fullPage: true });
  await page.goto(`${PATH}?ban=${draft}&xem=truong`);
  await expect(gridCell(page, ofClass, lessons[0])).toHaveAccessibleName(/phân công hết hiệu lực/);
  await page.screenshot({ path: test.info().outputPath("het-hieu-luc-toan-truong.png") });

  await page.goto(url);
  const open = page.getByRole("button", { name: "Công bố", exact: true });
  const attempt = await capture(page, `"id":${draft}`, () => open.click());
  const refused = page.getByRole("dialog", { name: "Chưa công bố được" });
  const ended = "phân công đã kết thúc ngày 31/01/2027, trước ngày áp dụng 22/02/2027";
  await expect(refused).toContainText(ended);
  await expect(refused).toContainText("Hãy gỡ các tiết này");
  await expect(refused.getByRole("button", { name: "Công bố" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("khong-cong-bo-duoc.png") });
  const [body] = JSON.parse(attempt.postData()!);
  expect(await replay(page, attempt, { ...body, confirmed: "Đồng ý" })).toContain(ended);
  expect(query("SELECT status FROM timetable_versions WHERE id = ?", draft)).toEqual([{ status: "draft" }]);
  await page.keyboard.press("Escape");
  await expect(refused).toHaveCount(0);

  // Gỡ ra thì được, hoàn tác thì không vì là xếp thêm tiết cho phân công đã kết thúc.
  await gridCell(page, ofClass, lessons[0]).click();
  await page.getByRole("button", { name: "Gỡ ra" }).click();
  await settled(page);
  await page.getByRole("button", { name: "Hoàn tác" }).click();
  await expect(page.locator("[data-sonner-toast]")).toContainText(ended);
  await expect(gridCell(page, ofClass, lessons[0])).toHaveAccessibleName(/trống/);
  await expect(row).toContainText("Đủ tiết");

  // Kết thúc sau ngày áp dụng: xếp được, công bố được, nhưng nhắc phải có bản mới.
  setEnd("2027-03-14");
  await page.goto(url);
  await expect(row).toContainText("Thiếu 1");
  await trayItem(page, assignment).click();
  await gridCell(page, ofClass, lessons[0]).click();
  await settled(page);
  await expect(page.getByText(/^1 phân công kết thúc giữa thời gian áp dụng/)).toBeVisible();
  await expect(page.getByText("Tiết chưa xếp của cả trường")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("ket-thuc-giua-chung.png"), fullPage: true });
  await open.click();
  const dialog = page.getByRole("dialog", { name: 'Công bố "Đổi giáo viên"' });
  await expect(dialog).toContainText("1 phân công kết thúc giữa thời gian áp dụng");
  await expect(dialog).toContainText("cần bản mới từ ngày 15/03/2027");
  await expect(dialog).not.toContainText("chưa xếp");
  await page.screenshot({ path: test.info().outputPath("cong-bo-ket-thuc-giua-chung.png") });
  await dialog.getByRole("button", { name: "Hủy" }).click();

  setEnd(null);
  query("DELETE FROM timetable_versions WHERE id = ?", draft);
});

test("32 lớp: tiêu đề đứng yên khi cuộn, chọn một ô chỉ đổi cột của lớp đó", async ({ page }) => {
  const db = new Database(process.env.DATABASE_PATH!);
  const seeded = versionId(SEEDED);
  // Nhân bốn lần 8 lớp mẫu (32 lớp), mỗi lần một bộ GV riêng để không trùng giờ.
  db.transaction(() => {
    const { lastInsertRowid: version } = db
      .prepare(
        `INSERT INTO timetable_versions (semester_id, name, effective_from, status)
         SELECT semester_id, 'Trường lớn', '2027-02-01', 'draft' FROM timetable_versions WHERE id = ?`,
      )
      .run(seeded);
    for (const suffix of ["", "1", "2", "3"]) {
      const copy = (table: string, columns: string, values: string) =>
        suffix && db.prepare(`INSERT INTO ${table} (${columns}) ${values}`).run({ suffix });
      copy(
        "classes",
        "school_year_id, grade, name",
        "SELECT school_year_id, grade, name || @suffix FROM classes WHERE length(name) = 2",
      );
      copy(
        "staff",
        "code, full_name, kind",
        "SELECT code || '-' || @suffix, full_name || ' ' || char(64 + @suffix), kind FROM staff WHERE kind = 'teacher' AND length(code) = 4",
      );
      copy(
        "teaching_assignments",
        "semester_id, class_id, subject_id, staff_id, periods_per_week",
        `SELECT a.semester_id, c2.id, a.subject_id, p2.id, a.periods_per_week
         FROM teaching_assignments a
         JOIN classes c ON c.id = a.class_id AND length(c.name) = 2 JOIN classes c2 ON c2.name = c.name || @suffix
         JOIN staff p ON p.id = a.staff_id AND length(p.code) = 4 JOIN staff p2 ON p2.code = p.code || '-' || @suffix`,
      );
      db.prepare(
        `INSERT INTO timetable_slots (version_id, weekday, session, period, assignment_id, class_id, staff_id)
         SELECT @version, s.weekday, s.session, s.period, a2.id, a2.class_id, a2.staff_id
         FROM timetable_slots s
         JOIN teaching_assignments a ON a.id = s.assignment_id
         JOIN classes c ON c.id = a.class_id JOIN classes c2 ON c2.name = c.name || @suffix
         JOIN staff p ON p.id = a.staff_id
         JOIN staff p2 ON p2.code = p.code || CASE @suffix WHEN '' THEN '' ELSE '-' || @suffix END
         JOIN teaching_assignments a2 ON a2.class_id = c2.id AND a2.subject_id = a.subject_id AND a2.staff_id = p2.id AND a2.semester_id = a.semester_id
         WHERE s.version_id = @seeded`,
      ).run({ version, suffix, seeded });
    }
  })();
  db.close();

  const large = versionId("Trường lớn");
  expect(slotsOf(large)).toHaveLength(236 * 4);
  await loginAs(page, "admin");
  await page.goto(`${PATH}?ban=${large}&xem=truong`);
  await expect(page.getByRole("grid").getByRole("columnheader")).toHaveCount(33);

  const slot = slotsOf(large).at(-1)!;
  const last = gridCell(page, slot.class_id, slot);
  await last.scrollIntoViewIfNeeded();
  const header = page.getByRole("columnheader", { name: "9B3" });
  const [headerBox, gridBox, dayBox] = await Promise.all([
    header.boundingBox(),
    page.locator("[data-slot=table-container]", { has: page.getByRole("grid") }).boundingBox(),
    page.getByRole("rowheader", { name: "Thứ Sáu" }).boundingBox(),
  ]);
  expect(Math.abs(headerBox!.y - gridBox!.y)).toBeLessThan(3);
  expect(Math.abs(dayBox!.x - gridBox!.x)).toBeLessThan(3);

  // Ghi lại các ô bị đổi trên trang khi chọn một tiết.
  const outside = await page.evaluate(
    ([id, scope]) =>
      new Promise<string[]>((resolve) => {
        const touched = new Set<string>();
        const observer = new MutationObserver((records) => {
          for (const { target } of records) {
            const cell = (target as Element).closest?.("[data-cell]")?.getAttribute("data-cell");
            if (cell) touched.add(cell);
          }
        });
        observer.observe(document.querySelector("[role=grid]")!, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ["data-state", "aria-label", "class"],
        });
        document.querySelector<HTMLElement>(`[data-cell="${id}"]`)!.click();
        requestAnimationFrame(() =>
          setTimeout(() => {
            observer.disconnect();
            resolve([...touched].filter((cell) => !cell.startsWith(scope)));
          }, 0),
        );
      }),
    [`${slot.class_id}|${key(slot)}`, `${slot.class_id}|`],
  );
  await expect(last).toHaveAttribute("aria-pressed", "true");
  expect(outside).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("toan-truong-32-lop.png") });
  await page.emulateMedia({ media: "print" });
  await page.pdf({ path: test.info().outputPath("in-32-lop.pdf"), preferCSSPageSize: true });
});

test("GV bị chặn ở trang và ở mọi action", async ({ page }) => {
  const published = versionId(SEEDED);
  const draft = versionId("Trường lớn");
  const slots = slotsOf(draft);
  await loginAs(page, "homeroomTeacher");
  for (const path of [PATH, `${PATH}?ban=${draft}`, `${PATH}?xem=truong`]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Bạn không có quyền" })).toBeVisible();
    await expect(page.getByText("Trường lớn")).toHaveCount(0);
  }
  const forbidden = "Chức năng này chỉ dành cho Ban giám hiệu.";
  for (const [request, body] of [
    [changeRequest, { versionId: draft, change: { kind: "remove", lesson: lessonOf(slots[0]) } }],
    [publishRequest, { id: draft, expected: "", confirmed: null }],
    [updateRequest, { id: draft, name: "GV", effectiveFrom: "2027-02-01", expected: {} }],
    [deleteRequest, { id: draft, expected: "" }],
  ] as const) {
    expect(await replay(page, request, body)).toContain(forbidden);
  }
  expect(slotsOf(draft)).toEqual(slots);
  expect(slotsOf(published)).not.toHaveLength(0);
});
