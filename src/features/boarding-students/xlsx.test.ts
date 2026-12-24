import { deflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import { IMPORT_COLUMNS } from "./import-rows";
import { buildTemplate, MAX_UNZIPPED_BYTES, readSheet, SpreadsheetError, zipStored } from "./xlsx";

async function workbook(fill: (sheet: ExcelJS.Worksheet) => void): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  fill(book.addWorksheet("A"));
  return Buffer.from(await book.xlsx.writeBuffer());
}

/** Đổi một mục nén của zip thành dữ liệu giải nén rất lớn. */
function bomb(): Buffer {
  const packed = deflateRawSync(Buffer.alloc(MAX_UNZIPPED_BYTES + 1024));
  const file = zipStored([{ name: "xl/workbook.xml", data: packed }]);
  const central = file.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  file.writeUInt16LE(8, central + 10);
  return file;
}

describe("readSheet", () => {
  it("đọc ô ngày, công thức lấy kết quả, chữ định dạng gộp lại", async () => {
    const file = await workbook((sheet) => {
      sheet.addRow(["Mã", "Ngày", "Công thức", "Chữ"]);
      sheet.addRow([
        "A1",
        new Date("2015-03-09T00:00:00Z"),
        { formula: "1+1", result: 2 },
        { richText: [{ text: "Nguyễn " }, { font: { bold: true }, text: "An" }] },
      ]);
      sheet.getCell("B2").numFmt = "dd/mm/yyyy";
    });
    const data = await readSheet(file);
    expect(data.rows).toEqual([
      { row: 2, cells: ["A1", new Date("2015-03-09T00:00:00Z"), 2, "Nguyễn An"] },
    ]);
  });

  it("ô lỗi và công thức không có kết quả không bị coi là trống", async () => {
    const file = await workbook((sheet) => {
      sheet.addRow(["A", "B", "C"]);
      sheet.addRow([{ error: "#N/A" }, { formula: "X1", result: { error: "#REF!" } }, { formula: "X1" }]);
    });
    const [row] = (await readSheet(file)).rows;
    expect(row.cells).toMatchObject([
      { error: expect.stringContaining("#N/A") },
      { error: expect.stringContaining("#REF!") },
      { error: expect.stringContaining("không có kết quả") },
    ]);
  });

  it("bỏ vùng khổng lồ thay vì trải ra từng ô", async () => {
    const file = await workbook((sheet) => {
      sheet.addRow(["Mã"]);
      sheet.addRow(["A1"]);
      sheet.mergeCells("C1:D2");
      (sheet as unknown as { dataValidations: { add(range: string, rule: object): void } })
        .dataValidations.add("E1:E50", { type: "list", formulae: ['"a,b"'] });
    });
    const data = await readSheet(file);
    expect(data.rows[0].cells[0]).toBe("A1");
  });

  it("từ chối file không phải xlsx, file cụt và file nén quá lớn", async () => {
    const good = await workbook((sheet) => sheet.addRow(["Mã"]));
    for (const file of [Buffer.from("không phải zip"), good.subarray(0, 300), Buffer.alloc(0)]) {
      await expect(readSheet(file)).rejects.toThrow(SpreadsheetError);
    }
    await expect(readSheet(bomb())).rejects.toThrow("quá lớn");
  });

  it("file mẫu đọc lại được, đủ tiêu đề và chưa có dòng nào", async () => {
    const data = await readSheet(await buildTemplate(["6A"], ["Phòng ăn 1 (ăn)"]));
    expect(data.header).toEqual(Object.values(IMPORT_COLUMNS));
    expect(data.rows).toEqual([]);
  });
});
