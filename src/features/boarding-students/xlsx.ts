/**
 * Đọc file .xlsx do người dùng tải lên và tạo file mẫu. File tải lên là dữ liệu không tin cậy: giải
 * nén có giới hạn, chỉ giữ các phần chứa giá trị ô rồi mới đưa cho ExcelJS.
 */
import "server-only";
import { crc32, inflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";

import { IMPORT_COLUMNS, type CellValue, type SheetData } from "./import-rows";
import { MAX_IMPORT_ROWS } from "./schemas";

export class SpreadsheetError extends Error {}

const BROKEN = "File hỏng hoặc không phải file Excel .xlsx.";
const TOO_BIG = "File giải nén ra quá lớn. Hãy chép dữ liệu sang file mẫu mới rồi nhập lại.";
const MAX_ENTRIES = 200;
export const MAX_UNZIPPED_BYTES = 10 * 1024 * 1024;

const KEEP =
  /^(\[Content_Types\]\.xml|_rels\/\.rels|xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/sheet\d+\.xml))$/;

// ExcelJS trải các vùng này ra từng ô hoặc từng cột, nên một vùng khổng lồ làm treo máy chủ. Các
// phần còn lại trỏ tới file đã bỏ.
const WORKSHEET_DROP = [
  "cols",
  "mergeCells",
  "dataValidations",
  "conditionalFormatting",
  "hyperlinks",
  "tableParts",
  "drawing",
  "legacyDrawing",
  "picture",
];

/** Xóa mọi phần tử `<tag .../>` và `<tag ...>...</tag>`, duyệt một lượt. */
function stripElements(xml: string, tag: string): string {
  const open = new RegExp(`<${tag}(?=[\\s/>])`, "g");
  const close = `</${tag}>`;
  let result = "";
  let kept = 0;
  for (let match = open.exec(xml); match; match = open.exec(xml)) {
    const headEnd = xml.indexOf(">", match.index);
    if (headEnd < 0) throw new SpreadsheetError(BROKEN);
    let end = headEnd + 1;
    if (xml[headEnd - 1] !== "/") {
      const closeAt = xml.indexOf(close, end);
      if (closeAt < 0) throw new SpreadsheetError(BROKEN);
      end = closeAt + close.length;
    }
    result += xml.slice(kept, match.index);
    kept = end;
    open.lastIndex = end;
  }
  return result + xml.slice(kept);
}

interface Entry {
  name: string;
  data: Buffer;
}

/** Giải nén theo mục lục của zip, dừng ngay khi tổng dung lượng thật vượt giới hạn. */
function unzip(file: Buffer): Entry[] {
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || file.readUInt32LE(0) !== 0x04034b50) throw new SpreadsheetError(BROKEN);
  const count = file.readUInt16LE(end + 10);
  if (count > MAX_ENTRIES) throw new SpreadsheetError(TOO_BIG);
  let offset = file.readUInt32LE(end + 16);
  let budget = MAX_UNZIPPED_BYTES;
  const entries: Entry[] = [];
  for (let index = 0; index < count; index += 1) {
    if (file.readUInt32LE(offset) !== 0x02014b50) throw new SpreadsheetError(BROKEN);
    const flags = file.readUInt16LE(offset + 8);
    const method = file.readUInt16LE(offset + 10);
    const size = file.readUInt32LE(offset + 20);
    const nameLength = file.readUInt16LE(offset + 28);
    const skip = file.readUInt16LE(offset + 30) + file.readUInt16LE(offset + 32);
    const local = file.readUInt32LE(offset + 42);
    const name = file.toString("utf8", offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + skip;
    if (!KEEP.test(name)) continue;
    if (flags & 1 || (method !== 0 && method !== 8)) throw new SpreadsheetError(BROKEN);
    if (file.readUInt32LE(local) !== 0x04034b50) throw new SpreadsheetError(BROKEN);
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    const packed = file.subarray(start, start + size);
    if (packed.length !== size) throw new SpreadsheetError(BROKEN);
    let data: Buffer;
    try {
      data = method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: budget + 1 });
    } catch (error) {
      const tooBig = (error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE";
      throw new SpreadsheetError(tooBig ? TOO_BIG : BROKEN);
    }
    budget -= data.length;
    if (budget < 0) throw new SpreadsheetError(TOO_BIG);
    entries.push({ name, data });
  }
  return entries;
}

/** Đóng gói lại không nén, để ExcelJS đọc đúng những gì đã kiểm tra. */
export function zipStored(entries: Entry[]): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(nameBytes.length, 22);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common, nameBytes, data]);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    common.copy(central, 6);
    central.writeUInt32LE(offset, 42);
    directory.push(central, nameBytes);
    parts.push(local);
    offset += local.length;
  }
  const size = directory.reduce((total, part) => total + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}

function sanitize(file: Buffer): Buffer {
  let entries: Entry[];
  try {
    entries = unzip(file);
  } catch (error) {
    // Vị trí đọc ngoài file là file hỏng.
    throw error instanceof SpreadsheetError ? error : new SpreadsheetError(BROKEN);
  }
  if (!entries.some((entry) => entry.name === "xl/workbook.xml")) {
    throw new SpreadsheetError(BROKEN);
  }
  return zipStored(
    entries.map(({ name, data }) => {
      let drop: string[] = [];
      if (name.startsWith("xl/worksheets/")) drop = WORKSHEET_DROP;
      else if (name === "xl/workbook.xml") drop = ["definedNames"];
      if (drop.length === 0) return { name, data };
      const xml = drop.reduce(stripElements, data.toString("utf8"));
      return { name, data: Buffer.from(xml, "utf8") };
    }),
  );
}

const NO_RESULT =
  "Ô công thức không có kết quả lưu sẵn. Hãy dán lại dưới dạng giá trị rồi nhập lại.";

/** Ô công thức chỉ lấy kết quả đã lưu, không bao giờ tính lại. */
function plainValue(value: unknown): CellValue {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? { error: "Ô ngày bị lỗi." } : value;
  }
  if (typeof value !== "object") return value as string | number | boolean;
  const cell = value as {
    richText?: { text?: unknown }[];
    text?: unknown;
    result?: unknown;
    error?: unknown;
  };
  if (cell.richText) return cell.richText.map((part) => String(part.text ?? "")).join("");
  if ("error" in cell) return { error: `Ô bị lỗi công thức (${String(cell.error).slice(0, 20)}).` };
  if ("text" in cell) return plainValue(cell.text);
  if ("formula" in cell || "sharedFormula" in cell) {
    return cell.result === undefined ? { error: NO_RESULT } : plainValue(cell.result);
  }
  return null;
}

const MAX_COLUMNS = 50;

export async function readSheet(file: Buffer): Promise<SheetData> {
  const clean = sanitize(file);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(clean as unknown as ArrayBuffer);
  } catch {
    throw new SpreadsheetError(BROKEN);
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new SpreadsheetError("File không có trang tính nào.");

  const data: SheetData = { header: [], rows: [] };
  sheet.eachRow((row, rowNumber) => {
    const cells: CellValue[] = [];
    row.eachCell((cell, column) => {
      if (column <= MAX_COLUMNS) cells[column - 1] = plainValue(cell.value);
    });
    const filled = Array.from(cells, (value) => value ?? null);
    if (rowNumber === 1) data.header = filled;
    else if (filled.some((value) => value !== null && value !== "")) {
      // Dừng sớm; `planImport` báo lỗi khi quá giới hạn.
      if (data.rows.length <= MAX_IMPORT_ROWS) data.rows.push({ row: rowNumber, cells: filled });
    }
  });
  return data;
}

export async function buildTemplate(classNames: string[], rooms: string[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Học sinh", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = Object.values(IMPORT_COLUMNS).map((header) => ({
    header,
    width: Math.max(14, header.length + 4),
    // Dạng văn bản để giữ số 0 đầu số điện thoại và chữ dd/mm/yyyy.
    style: { numFmt: "@" },
  }));
  sheet.getRow(1).font = { bold: true };

  const guide = workbook.addWorksheet("Hướng dẫn");
  guide.getColumn(1).width = 90;
  guide.addRows(
    [
      "Nhập từ trang tính đầu tiên, mỗi học sinh một dòng. Bắt buộc: Mã học sinh, Họ tên, Lớp.",
      "Ngày sinh: dd/mm/yyyy. Giới tính: Nam hoặc Nữ. Bán trú: có hoặc không.",
      "Mã đã có thì cập nhật học sinh đó; ô để trống giữ nguyên thông tin cũ.",
      "Đăng ký bán trú tạo từ file học thứ Hai đến thứ Sáu, chưa có ngày kết thúc.",
      `Lớp: ${classNames.join(", ")}`,
      "Phòng ăn, phòng ngủ:",
      ...rooms,
    ].map((line) => [line]),
  );
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
