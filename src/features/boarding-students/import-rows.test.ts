import { describe, expect, it } from "vitest";

import {
  IMPORT_COLUMNS,
  parseBirthDate,
  parsePhone,
  planImport,
  type CellValue,
  type ImportContext,
} from "./import-rows";

const context: ImportContext = {
  fromDate: "2027-01-13",
  today: "2027-01-13",
  classes: [{ id: 1, name: "6A" }],
  locations: [
    { id: 1, name: "Phòng ăn 1", kind: "an" },
    { id: 2, name: "Phòng ngủ 1", kind: "ngu" },
  ],
  students: [{ id: 7, code: "HS001", active: true }],
  enrollments: [
    {
      id: 3,
      studentId: 7,
      fromDate: "2026-09-07",
      toDate: null,
      weekdays: [2, 4],
      mealLocationId: 1,
      sleepLocationId: 2,
      dietNote: null,
    },
  ],
};

const header = Object.values(IMPORT_COLUMNS);
const row = (values: Partial<Record<keyof typeof IMPORT_COLUMNS, CellValue>>): CellValue[] =>
  Object.keys(IMPORT_COLUMNS).map(
    (key) => values[key as keyof typeof IMPORT_COLUMNS] ?? null,
  );
const sheet = (...rows: CellValue[][]) => ({
  header,
  rows: rows.map((cells, index) => ({ row: index + 2, cells })),
});
const base = { code: "HS900", fullName: "Học Sinh Giả", className: "6a" };

describe("planImport", () => {
  it("nhận tiêu đề khác hoa thường, không dấu", () => {
    const plan = planImport(
      { header: ["MA HOC SINH", "ho ten", "LỚP", "Ghi chú khác"], rows: [{ row: 2, cells: ["A1", "Em A", "6A"] }] },
      context,
    );
    expect(plan.errors).toEqual([]);
    expect(plan.rows).toHaveLength(1);
    expect(plan.warnings.join()).toContain("Ghi chú khác");
  });

  it("thiếu cột bắt buộc là lỗi", () => {
    const plan = planImport({ header: ["Họ tên"], rows: [] }, context);
    expect(plan.errors.map((error) => error.column)).toEqual(["Mã học sinh", "Lớp"]);
  });

  it("báo đúng dòng Excel và tên cột, có lỗi thì không trả dòng nào", () => {
    const plan = planImport(
      sheet(
        row(base),
        row({ ...base, code: "hs900" }),
        row({ ...base, code: "HS901", className: "5C", birthDate: "31/02/2015", boarding: "có", mealRoom: "Phòng ngủ 1" }),
        row({ ...base, code: "HS902", gender: "khác", parentPhone: "abc", mealRoom: "Phòng ăn 1" }),
      ),
      context,
    );
    expect(plan.rows).toEqual([]);
    expect(plan.errors.map((error) => `${error.row}:${error.column}`)).toEqual([
      "3:Mã học sinh",
      "4:Ngày sinh",
      "4:Lớp",
      "4:Phòng ăn",
      "5:Giới tính",
      "5:Điện thoại phụ huynh",
      "5:Phòng ăn",
    ]);
  });

  it("mã đã có thì cập nhật; đổi phòng đóng bản đang mở và giữ các thứ", () => {
    const plan = planImport(
      sheet(row({ ...base, code: "hs001", boarding: "Có", dietNote: "Không ăn cá" }), row(base)),
      context,
    );
    expect(plan.errors).toEqual([]);
    expect(plan.rows[0]).toMatchObject({
      studentId: 7,
      code: "HS001",
      enrollment: {
        weekdays: [2, 4],
        mealLocationId: 1,
        dietNote: "Không ăn cá",
        close: [{ id: 3, toDate: "2027-01-12" }],
      },
    });
    expect(plan.rows[1]).toMatchObject({ studentId: null, enrollment: null });
  });

  it("đăng ký không đổi thì không tạo bản mới", () => {
    const plan = planImport(sheet(row({ ...base, code: "HS001", boarding: "co" })), context);
    expect(plan.rows[0].enrollment).toBeNull();
  });

  const boundedContext = {
    ...context,
    enrollments: [{ ...context.enrollments[0], toDate: "2027-05-22" }],
  };
  const changed = sheet(row({ ...base, code: "HS001", boarding: "có", dietNote: "x" }));

  it("đăng ký có hạn: đóng bản cũ, bản mới giữ ngày kết thúc", () => {
    const plan = planImport(changed, boundedContext);
    expect(plan.errors).toEqual([]);
    expect(plan.rows[0].enrollment).toMatchObject({
      toDate: "2027-05-22",
      replace: null,
      close: [{ id: 3, toDate: "2027-01-12" }],
    });
  });

  it("đăng ký có hạn bắt đầu cùng ngày thì cập nhật bản đó", () => {
    const plan = planImport(changed, { ...boundedContext, fromDate: "2026-09-07" });
    expect(plan.rows[0].enrollment).toMatchObject({ toDate: "2027-05-22", replace: 3, close: [] });
  });

  it("phòng không đổi mà đăng ký có hạn thì cảnh báo ngày hết hạn", () => {
    const plan = planImport(sheet(row({ ...base, code: "HS001", boarding: "có" })), boundedContext);
    expect(plan.rows[0].enrollment).toBeNull();
    expect(plan.warnings.join()).toContain("hết hạn ngày 22/05/2027");
  });

  it("từ chối ngày sinh sau hôm nay", () => {
    const plan = planImport(sheet(row({ ...base, birthDate: "14/01/2027" })), context);
    expect(plan.errors).toEqual([
      { row: 2, column: "Ngày sinh", message: "Ngày sinh không được sau hôm nay." },
    ]);
  });

  it("ô lỗi báo đúng dòng, đúng cột và chỉ một lần", () => {
    const plan = planImport(
      sheet(row({ ...base, fullName: { error: "Lỗi A" }, parentPhone: { error: "Lỗi B" } })),
      context,
    );
    expect(plan.errors).toEqual([
      { row: 2, column: "Họ tên", message: "Lỗi A" },
      { row: 2, column: "Điện thoại phụ huynh", message: "Lỗi B" },
    ]);
  });

  it("giới hạn 2.000 dòng", () => {
    const rows = Array.from({ length: 2001 }, (_, index) => row({ ...base, code: `X${index}` }));
    expect(planImport(sheet(...rows), context).errors[0].message).toContain("hơn 2.000 dòng");
  });
});

describe("đọc ô", () => {
  it("ngày dạng ô ngày và dd/mm/yyyy", () => {
    expect(parseBirthDate(new Date("2015-03-09T00:00:00Z"))).toBe("2015-03-09");
    expect(parseBirthDate("9/3/2015")).toBe("2015-03-09");
    expect(parseBirthDate("2015-03-09")).toBeUndefined();
    expect(parseBirthDate(42000)).toBeUndefined();
    expect(parseBirthDate("")).toBeNull();
  });

  it("số điện thoại kiểu số được trả lại số 0 đầu", () => {
    expect(parsePhone(912345678)).toBe("0912345678");
    expect(parsePhone("0912 345 678")).toBe("0912 345 678");
    expect(parsePhone("=1+1")).toBeUndefined();
  });
});
