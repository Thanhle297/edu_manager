/** Gọi thẳng các route trên một file SQLite tạm rồi đọc lại file bằng ExcelJS. */
import ExcelJS from "exceljs";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as dutyPay } from "@/app/api/export/cong-truc/route";
import { GET as substitutionsRoute } from "@/app/api/export/day-thay/route";
import { GET as assignmentsRoute } from "@/app/api/export/phan-cong/route";
import { GET as meals } from "@/app/api/export/suat-an/route";
import { GET as timetable } from "@/app/api/export/thoi-khoa-bieu/route";
import { GET as workload } from "@/app/api/export/tong-hop-tiet/route";
import type { Db } from "@/db/client";
import {
  boardingAttendance,
  boardingDuties,
  boardingEnrollments,
  classes,
  leaves,
  semesters,
  staff,
  students,
  substitutions,
  teachingAssignments,
  timetableSlots,
  timetableVersions,
  user,
} from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/test-db";
import { ForbiddenError, requireAdmin, UnauthenticatedError } from "@/server/authz";

import { dutyPayReport } from "./reports";
import { buildWorkbook, sheetName, slugify, type ReportSpec } from "./workbook";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db/client", async (original) => ({
  ...(await original<typeof import("@/db/client")>()),
  getDb: () => state.db,
}));
vi.mock("@/server/authz", async (original) => ({
  ...(await original<typeof import("@/server/authz")>()),
  requireAdmin: vi.fn(),
}));

let test: TestDb;
let db: Db;

beforeEach(() => {
  process.env.E2E_TODAY = "2027-01-13";
  test = createTestDb({ seed: true });
  db = test.db;
  state.db = db;
});

afterEach(() => {
  delete process.env.E2E_TODAY;
  delete process.env.SCHOOL_NAME;
  vi.mocked(requireAdmin).mockReset();
  test.cleanup();
});

type Route = (request: Request) => Promise<Response>;
const call = (route: Route, query: string) => route(new Request(`http://localhost/x?${query}`));

async function read(data: ArrayBuffer | Uint8Array) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(data as ArrayBuffer);
  return workbook;
}

async function download(route: Route, query: string) {
  const response = await call(route, query);
  expect(response.status, await response.clone().text().then((text) => text.slice(0, 200))).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const fileName = /^attachment; filename="([a-z0-9-]+\.xlsx)"$/.exec(
    response.headers.get("content-disposition")!,
  )?.[1];
  return { fileName, workbook: await read(await response.arrayBuffer()) };
}

/** Các dòng của bảng: từ dòng tiêu đề (cố định khi cuộn) trở xuống. */
function table(workbook: ExcelJS.Workbook, name: string) {
  const sheet = workbook.getWorksheet(name)!;
  const headerRow = (sheet.views[0] as { ySplit: number }).ySplit;
  const rows: unknown[][] = [];
  sheet.eachRow((row, number) => {
    if (number < headerRow) return;
    rows.push(Array.from({ length: sheet.columnCount }, (_, index) => row.getCell(index + 1).value));
  });
  const [header, ...body] = rows;
  return { sheet, headerRow, header: header as string[], body };
}

const textsOf = (workbook: ExcelJS.Workbook) =>
  workbook.worksheets.flatMap((sheet) => {
    const texts: string[] = [];
    sheet.eachRow((row) => row.eachCell((cell) => texts.push(String(cell.value))));
    return texts;
  });

const semester = () => db.select().from(semesters).where(eq(semesters.isCurrent, true)).get()!;
const version = () => db.select().from(timetableVersions).get()!;

describe("phân công", () => {
  it("ma trận lớp x môn khớp dữ liệu mẫu, có sheet chi tiết và khổ in", async () => {
    process.env.SCHOOL_NAME = "Trường THCS Thử";
    const { fileName, workbook } = await download(assignmentsRoute, `semesterId=${semester().id}`);
    expect(fileName).toBe("phan-cong-hk2-2026-2027.xlsx");
    const all = db.select().from(teachingAssignments).all();
    const sum = all.reduce((total, row) => total + row.periodsPerWeek, 0);

    const matrix = table(workbook, "Lớp x môn");
    const totals = matrix.body.find((row) => row[0] === "Tổng")!;
    expect(totals.at(-1)).toBe(sum);
    const sixA = matrix.body.find((row) => row[0] === "6A")!;
    expect(sixA[matrix.header.indexOf("Toán")]).toBe("Lê Minh Đức (4)");

    expect(matrix.sheet.getCell("A1").value).toBe("Trường THCS Thử");
    expect(textsOf(workbook)).toContain("Ngày xuất: 13/01/2027");
    expect(matrix.sheet.pageSetup).toMatchObject({
      paperSize: 9,
      orientation: "landscape",
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: `${matrix.headerRow}:${matrix.headerRow}`,
    });
    expect(matrix.sheet.getCell(matrix.headerRow, 1).border.bottom?.style).toBe("thin");
    expect(table(workbook, "Chi tiết").body).toHaveLength(all.length);
  });

  it("ngày bắt đầu là ô ngày dd/mm/yyyy", async () => {
    const first = db.select().from(teachingAssignments).get()!;
    db.update(teachingAssignments)
      .set({ fromDate: "2027-01-12" })
      .where(eq(teachingAssignments.id, first.id))
      .run();
    const { workbook } = await download(assignmentsRoute, `semesterId=${semester().id}`);
    const detail = table(workbook, "Chi tiết");
    const column = detail.header.indexOf("Từ ngày");
    const row = detail.body.findIndex((values) => values[column] instanceof Date);
    expect(detail.body[row][column]).toEqual(new Date("2027-01-12T00:00:00Z"));
    expect(detail.sheet.getCell(detail.headerRow + 1 + row, column + 1).numFmt).toBe("dd/mm/yyyy");
  });

  it("đổi GV từ một ngày: xuất trước và sau ngày đó ra khác nhau", async () => {
    const people = db.select().from(staff).all();
    const idOf = (name: string) => people.find((person) => person.fullName === name)!.id;
    const sixA = db.select().from(classes).where(eq(classes.name, "6A")).get()!;
    const old = db
      .select()
      .from(teachingAssignments)
      .where(
        and(
          eq(teachingAssignments.staffId, idOf("Lê Minh Đức")),
          eq(teachingAssignments.classId, sixA.id),
        ),
      )
      .get()!;
    db.update(teachingAssignments)
      .set({ toDate: "2027-01-31" })
      .where(eq(teachingAssignments.id, old.id))
      .run();
    db.insert(teachingAssignments)
      .values({ ...old, id: undefined, staffId: idOf("Phạm Thu Hà"), fromDate: "2027-02-01" })
      .run();

    async function at(day: string) {
      const query = `semesterId=${semester().id}&ngay=${day}`;
      const matrix = table((await download(assignmentsRoute, query)).workbook, "Lớp x môn");
      const hours = table((await download(workload, query)).workbook, "Tổng hợp tiết");
      return {
        teacher: matrix.body.find((row) => row[0] === "6A")![matrix.header.indexOf("Toán")],
        periods: hours.body.find((row) => row[1] === "Lê Minh Đức")![
          hours.header.indexOf("Tổng tiết/tuần")
        ],
      };
    }
    expect(await at("2027-01-31")).toEqual({ teacher: "Lê Minh Đức (4)", periods: 24 });
    expect(await at("2027-02-01")).toEqual({ teacher: "Phạm Thu Hà (4)", periods: 20 });
    // Ngoài học kỳ thì lấy ngày đầu hoặc ngày cuối.
    expect(await at("2026-09-01")).toEqual(await at("2027-01-11"));
    expect(await at("2027-12-01")).toEqual(await at("2027-02-01"));
    // Không gửi ngày thì lấy hôm nay (13/01).
    const { workbook } = await download(assignmentsRoute, `semesterId=${semester().id}`);
    expect(textsOf(workbook)).toContain("Số liệu tại ngày 13/01/2027");
  });

  it("GV ngừng hoạt động được ghi rõ", async () => {
    db.update(staff).set({ active: false }).where(eq(staff.fullName, "Lê Minh Đức")).run();
    const { workbook } = await download(workload, `semesterId=${semester().id}`);
    const names = table(workbook, "Tổng hợp tiết").body.map((row) => row[1]);
    expect(names).toContain("Lê Minh Đức (ngừng hoạt động)");
  });

  it("tổng hợp tiết: từng người và dòng tổng", async () => {
    const { workbook } = await download(workload, `semesterId=${semester().id}`);
    const { header, body } = table(workbook, "Tổng hợp tiết");
    const col = (name: string) => header.indexOf(name);
    const duc = body.find((row) => row[1] === "Lê Minh Đức")!;
    expect(duc[col("Tổng tiết/tuần")]).toBe(24);
    expect(duc[col("Thừa/thiếu tuần")]).toBe(4);
    expect(duc[col("Tổng tiết học kỳ")]).toBe(24 * 17);
    expect(duc[col("Chênh lệch học kỳ")]).toBe(4 * 17);
    const teachers = body.filter((row) => typeof row[0] === "number");
    const totals = body.find((row) => row[1] === "Tổng cộng")!;
    expect(totals[col("Tổng tiết/tuần")]).toBe(
      teachers.reduce((sum, row) => sum + Number(row[col("Tổng tiết/tuần")]), 0),
    );
  });
});

describe("thời khóa biểu", () => {
  const filled = (workbook: ExcelJS.Workbook) =>
    workbook.worksheets.reduce(
      (total, sheet) =>
        total +
        table(workbook, sheet.name).body.reduce(
          (count, row) => count + row.slice(3).filter(Boolean).length,
          0,
        ),
      0,
    );

  it("mỗi lớp hoặc GV một sheet, đủ số tiết", async () => {
    const slots = db.select().from(timetableSlots).all().length;
    const byClass = await download(timetable, `versionId=${version().id}&view=lop`);
    expect(byClass.workbook.worksheets).toHaveLength(8);
    expect(byClass.workbook.worksheets[0].name).toBe("Lớp 6A");
    expect(filled(byClass.workbook)).toBe(slots);
    const byTeacher = await download(timetable, `versionId=${version().id}&view=gv`);
    expect(filled(byTeacher.workbook)).toBe(slots);
    for (const sheet of [...byClass.workbook.worksheets, ...byTeacher.workbook.worksheets]) {
      expect(sheet.pageSetup).toMatchObject({ fitToWidth: 1, fitToHeight: 1 });
      for (let column = 1; column <= sheet.columnCount; column += 1) {
        expect(sheet.getColumn(column).width).toBeGreaterThan(0);
      }
    }
  });

  it("tên lớp nguy hiểm không thành công thức, tên trang tính vẫn hợp lệ", async () => {
    const name = "=1/2[x]*?";
    db.update(classes).set({ name }).where(eq(classes.name, "6A")).run();
    for (const view of ["lop", "gv"]) {
      const { workbook } = await download(timetable, `versionId=${version().id}&view=${view}`);
      expect(textsOf(workbook).some((text) => text.includes(name))).toBe(true);
      for (const sheet of workbook.worksheets) {
        expect(sheet.name).not.toMatch(/[*?:\\/[\]]/);
        sheet.eachRow((row) =>
          row.eachCell((cell) => expect(cell.type).not.toBe(ExcelJS.ValueType.Formula)),
        );
      }
    }
  });

  it("bản trống vẫn ra file", async () => {
    db.delete(timetableSlots).run();
    const { workbook } = await download(timetable, `versionId=${version().id}&view=gv`);
    expect(textsOf(workbook)).toContain("Không có dữ liệu.");
  });
});

describe("dạy thay", () => {
  it("chi tiết từng tiết và tổng theo người", async () => {
    const slot = db.select().from(timetableSlots).where(eq(timetableSlots.weekday, 2)).get()!;
    db.insert(leaves)
      .values({ staffId: slot.staffId, fromDate: "2027-01-11", toDate: "2027-01-11" })
      .run();
    // Người dạy thay phải rảnh cả thứ Hai, để lượt này không bị đánh dấu cần xem lại.
    const busy = new Set(
      db
        .select()
        .from(timetableSlots)
        .where(eq(timetableSlots.weekday, 2))
        .all()
        .map((item) => item.staffId),
    );
    const other = db.select().from(staff).all().find((item) => !busy.has(item.id))!;
    db.insert(substitutions)
      .values({
        date: "2027-01-11",
        slotId: slot.id,
        session: slot.session,
        period: slot.period,
        absentStaffId: slot.staffId,
        substituteStaffId: other.id,
        note: "=HYPERLINK(1)",
      })
      .run();
    const { fileName, workbook } = await download(
      substitutionsRoute,
      "from=2027-01-01&to=2027-01-31",
    );
    expect(fileName).toBe("day-thay-2027-01-01-den-2027-01-31.xlsx");
    const detail = table(workbook, "Chi tiết");
    const summary = table(workbook, "Tổng hợp");
    const totals = summary.body.find((row) => row[2] === "Tổng cộng")!;
    const total = (name: string) => totals[summary.header.indexOf(name)];
    // Người này có 5 tiết thứ Hai: 1 tiết đã có người dạy thay, 4 tiết chưa.
    expect(detail.body).toHaveLength(5);
    expect(total("Số tiết vắng")).toBe(5);
    expect(total("Tổng lượt đã phân")).toBe(1);
    expect(total("Đã dạy thay")).toBe(1);
    expect(total("Vắng chưa có người thay")).toBe(4);
    const states = detail.body.map((row) => row[detail.header.indexOf("Tình trạng")]);
    expect(states.filter((value) => value === "Đã dạy thay")).toHaveLength(1);
    expect(states.filter((value) => value === "Chưa có người dạy thay")).toHaveLength(4);
    const noted = detail.body.find((row) => String(row.at(-1)).includes("=HYPERLINK(1)"));
    expect(typeof noted!.at(-1)).toBe("string");
  });

  it("không có gì và có ngày nghỉ", async () => {
    const { workbook } = await download(substitutionsRoute, "from=2027-02-01&to=2027-02-05");
    expect(textsOf(workbook)).toContain("Không có dữ liệu.");
    expect(textsOf(workbook)).toContain("Ngày 03/02/2027 trường nghỉ: Tết Nguyên đán.");
  });
});

describe("công trực", () => {
  it("cộng theo người và ca", async () => {
    const duties = db.select().from(boardingDuties).all().slice(0, 3);
    for (const duty of duties) {
      db.update(boardingDuties)
        .set({ status: "done", rateVndSnapshot: 50_000 })
        .where(eq(boardingDuties.id, duty.id))
        .run();
    }
    const done = db.select().from(boardingDuties).where(eq(boardingDuties.status, "done")).all();
    const { fileName, workbook } = await download(dutyPay, "month=2027-01");
    expect(fileName).toBe("cong-truc-2027-01.xlsx");
    const { header, body, sheet, headerRow } = table(workbook, "Công trực");
    const totals = body.find((row) => row[2] === "Tổng cộng")!;
    expect(totals[header.indexOf("Tổng lượt")]).toBe(done.length);
    expect(totals[header.indexOf("Tổng tiền (đồng)")]).toBe(
      done.reduce((sum, row) => sum + (row.rateVndSnapshot ?? 0), 0),
    );
    expect(totals[header.indexOf("Lượt thiếu đơn giá")]).toBe(0);
    expect(sheet.getCell(headerRow + 1, header.length).numFmt).toBe("#,##0");
  });

  // Cơ sở dữ liệu không cho lượt đã trực thiếu đơn giá, nên thử trên hàm thuần.
  it("nêu lượt thiếu đơn giá", () => {
    const totals = { count: 1, amountVnd: 0, missingRateCount: 1 };
    const report = dutyPayReport({
      summary: {
        month: "2027-01",
        staff: [
          {
            staffId: 1,
            fullName: "A",
            ...totals,
            shifts: [{ shiftId: 1, shiftName: "Ca", ...totals }],
          },
        ],
        total: totals,
        warnings: [{ code: "missing_rate", dutyId: 1, staffId: 1, message: "Thiếu đơn giá của A" }],
      },
      shifts: [{ id: 1, name: "Ca" }],
      codes: { 1: "BM01" },
      unconfirmed: 2,
    });
    expect(report.sheets[0].notes).toContain("Thiếu đơn giá của A");
    expect(report.sheets[0].totals?.slice(-3)).toEqual([1, 1, 0]);
  });

  it("tháng không có lượt nào", async () => {
    const { workbook } = await download(dutyPay, "month=2030-01");
    expect(textsOf(workbook)).toContain("Không có dữ liệu.");
  });
});

describe("suất ăn", () => {
  it("số suất cụ thể, trừ học sinh đã báo vắng", async () => {
    const totals = async () => {
      const { workbook } = await download(meals, "date=2027-01-13");
      return table(workbook, "Theo lớp").body.at(-1);
    };
    expect(await totals()).toEqual(["Tổng cộng", 64, 0, 64]);
    const enrollment = db.select().from(boardingEnrollments).get()!;
    const at = new Date();
    db.insert(user)
      .values({ id: "u1", name: "BGH", email: "bgh@example.com", createdAt: at, updatedAt: at })
      .run();
    db.insert(boardingAttendance)
      .values({
        studentId: enrollment.studentId,
        date: "2027-01-13",
        status: "excused",
        markedBy: "u1",
      })
      .run();
    expect(await totals()).toEqual(["Tổng cộng", 64, 1, 63]);
  });

  it("tổng theo lớp và phòng bằng nhau, ghi chú nguy hiểm giữ nguyên văn", async () => {
    const enrollment = db.select().from(boardingEnrollments).get()!;
    db.update(boardingEnrollments)
      .set({ dietNote: "@SUM(A1)", weekdays: [2, 3, 4, 5, 6] })
      .where(eq(boardingEnrollments.id, enrollment.id))
      .run();
    db.update(students)
      .set({ fullName: "=1+1", active: true })
      .where(eq(students.id, enrollment.studentId))
      .run();
    const { workbook } = await download(meals, "date=2027-01-13");
    const last = (name: string) => table(workbook, name).body.at(-1)!;
    expect(last("Theo lớp")[0]).toBe("Tổng cộng");
    expect(Number(last("Theo lớp")[1])).toBeGreaterThan(0);
    expect(last("Theo phòng ăn")).toEqual(last("Theo lớp"));
    const diet = table(workbook, "Ăn kiêng");
    const row = diet.body.find((values) => values[0] === "=1+1")!;
    expect(row[3]).toBe("@SUM(A1)");
  });

  it("ngày nghỉ ghi rõ tên và bằng 0", async () => {
    const { workbook } = await download(meals, "date=2027-02-03");
    expect(textsOf(workbook)).toContain("TRƯỜNG NGHỈ: Tết Nguyên đán. Không có suất ăn.");
    expect(table(workbook, "Theo lớp").body.at(-1)).toEqual(["Tổng cộng", 0, 0, 0]);
  });
});

describe("workbook", () => {
  const dangerous = [
    "=1+1",
    "+84 901",
    "-2",
    "@a",
    "\t=1",
    "\n=1",
    "a_x0041_b",
    "_x000D_",
    "  =1 ",
  ];

  it("chuỗi nguy hiểm là văn bản và đọc lại đúng nội dung", async () => {
    const report: ReportSpec = {
      fileName: "x",
      title: "=T",
      period: [],
      sheets: [
        { name: "a", columns: [{ header: "=H", width: 10 }], rows: dangerous.map((text) => [text]) },
      ],
    };
    const workbook = await read(await buildWorkbook(report, { school: "=S", date: "2027-01-13" }));
    const { header, body, sheet } = table(workbook, "a");
    expect(header).toEqual(["=H"]);
    expect(sheet.getCell("A1").value).toBe("=S");
    expect(body.map((row) => row[0])).toEqual(dangerous);
    sheet.eachRow((row) =>
      row.eachCell((cell) => expect(cell.type).not.toBe(ExcelJS.ValueType.Formula)),
    );
  });

  it("tên trang tính hợp lệ, không trùng", () => {
    const used = new Set<string>();
    const names = ["a/b:c*d?[e]\\", "x".repeat(40), "X".repeat(40), "History", "", "O'Neil"].map(
      (raw) => sheetName(raw, used),
    );
    for (const name of names) {
      expect(name.length).toBeLessThanOrEqual(31);
      expect(name).not.toMatch(/[*?:\\/[\]']/);
    }
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(names.length);
    expect(slugify("Đặng Thị Mai 2026-2027")).toBe("dang-thi-mai-2026-2027");
  });
});

describe("lỗi", () => {
  const routes: [Route, string][] = [
    [assignmentsRoute, "semesterId=1"],
    [workload, "semesterId=1"],
    [timetable, "versionId=1&view=lop"],
    [substitutionsRoute, "from=2027-01-01&to=2027-01-31"],
    [dutyPay, "month=2027-01"],
    [meals, "date=2027-01-13"],
  ];

  it.each([
    [new UnauthenticatedError(), 401],
    [new ForbiddenError(), 403],
  ])("không đủ quyền: %s", async (error, status) => {
    vi.mocked(requireAdmin).mockRejectedValue(error);
    for (const [route, query] of routes) {
      const response = await call(route, query);
      expect(response.status).toBe(status);
      expect(await response.text()).toBe(error.message);
    }
  });

  it("tham số sai hoặc thiếu trả 400, không tìm thấy trả 404", async () => {
    const bad: [Route, string][] = [
      ...routes.map(([route]): [Route, string] => [route, ""]),
      [assignmentsRoute, "semesterId=1.5"],
      [workload, "semesterId=-1"],
      [timetable, "versionId=1&view=truong"],
      [substitutionsRoute, "from=2027-02-01&to=2027-01-01"],
      [substitutionsRoute, "from=2027-01-01&to=2029-01-01"],
      [dutyPay, "month=2027-13"],
      [meals, "date=2027-02-30"],
    ];
    for (const [route, query] of bad) {
      const response = await call(route, query);
      expect(response.status, query).toBe(400);
      expect(response.headers.get("content-type")).toContain("text/plain");
    }
    expect((await call(assignmentsRoute, "semesterId=999")).status).toBe(404);
    expect((await call(timetable, "versionId=999&view=gv")).status).toBe(404);
  });

  it("lỗi bất ngờ không thành trang HTML", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(requireAdmin).mockRejectedValue(new Error("hỏng"));
    const response = await call(meals, "date=2027-01-13");
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("hỏng");
    log.mockRestore();
  });
});
