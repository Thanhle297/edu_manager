/** Dựng file .xlsx từ mô tả báo cáo: tiêu đề, kẻ bảng và khổ in dùng chung cho mọi báo cáo. */
import ExcelJS from "exceljs";

import { formatDate } from "@/domain";

export type CellInput = string | number | Date | null;

export interface Column {
  header: string;
  width: number;
  /** Cách hiện số; ô ngày (`Date`) luôn hiện dd/mm/yyyy. */
  money?: boolean;
}

export interface SheetSpec {
  name: string;
  /** Dòng riêng của trang tính, đặt dưới các dòng tiêu đề chung. */
  subtitle?: string;
  columns: Column[];
  rows: CellInput[][];
  totals?: CellInput[];
  notes?: string[];
  /** In gọn cả trang tính vào một trang giấy. */
  onePage?: boolean;
  /** Số cột bên trái giữ nguyên khi cuộn ngang. */
  frozenColumns?: number;
}

export interface ReportSpec {
  /** Không gồm đuôi `.xlsx`. */
  fileName: string;
  title: string;
  /** Học kỳ, khoảng thời gian và các ghi chú chung. */
  period: string[];
  sheets: SheetSpec[];
}

export interface ReportMeta {
  school: string;
  /** Ngày xuất, `YYYY-MM-DD`. */
  date: string;
}

/** Ngày `YYYY-MM-DD` thành giá trị ngày của Excel (không lệch múi giờ). */
export const excelDate = (date: string): Date => new Date(`${date}T00:00:00Z`);

/** Tên không dấu, chỉ gồm chữ thường, số và dấu gạch, dùng cho tên file. */
export function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Tên trang tính hợp lệ và không trùng với `used` (không phân biệt hoa thường). */
export function sheetName(raw: string, used: Set<string>): string {
  const clean =
    raw
      .replace(/[*?:\\/[\]\u0000-\u001f]/g, " ")
      // Dấu nháy đơn làm hỏng tham chiếu dòng tiêu đề khi in.
      .replace(/'/g, "’")
      .trim() || "Trang";
  let name = clean.slice(0, 31).trim();
  // "History" là tên Excel dành riêng.
  for (let index = 2; used.has(name.toLowerCase()) || name.toLowerCase() === "history"; index += 1) {
    const suffix = ` (${index})`;
    name = `${clean.slice(0, 31 - suffix.length).trim()}${suffix}`;
  }
  used.add(name.toLowerCase());
  return name;
}

/**
 * Chuỗi luôn được ghi là văn bản, không bao giờ là công thức. Chỉ cần che dạng `_xHHHH_`, vì Excel
 * giải mã nó thành ký tự khác; `\r\n` đổi thành `\n` như Excel vẫn hiểu.
 */
function textValue(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/_(?=x[0-9a-fA-F]{4}_)/g, "_x005F_");
}

const THIN = { style: "thin" } as const;
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };

function writeCell(cell: ExcelJS.Cell, value: CellInput, column?: Column): void {
  if (typeof value === "string") {
    cell.value = textValue(value);
    // Sửa ô trong Excel thì vẫn giữ là văn bản.
    if (/^[=+\-@\t\r\n]/.test(value)) cell.numFmt = "@";
    return;
  }
  cell.value = value;
  if (value instanceof Date) cell.numFmt = "dd/mm/yyyy";
  else if (value !== null && column?.money) cell.numFmt = "#,##0";
}

/** Ước lượng số dòng chữ, để ô nhiều dòng không bị cắt. */
function lineCount(value: CellInput, width: number): number {
  if (typeof value !== "string") return 1;
  return value
    .split("\n")
    .reduce((total, line) => total + Math.max(1, Math.ceil(line.length / width)), 0);
}

function addSheet(
  workbook: ExcelJS.Workbook,
  report: ReportSpec,
  spec: SheetSpec,
  meta: ReportMeta,
  name: string,
): void {
  const sheet = workbook.addWorksheet(name);
  const { columns } = spec;
  const last = columns.length;
  columns.forEach((column, index) => {
    // ExcelJS coi độ rộng đúng bằng 9 là mặc định và không ghi vào file.
    sheet.getColumn(index + 1).width = column.width === 9 ? 9.1 : column.width;
  });

  let line = 0;
  /** Một dòng chữ trải hết chiều ngang của bảng. */
  const banner = (text: string, font?: Partial<ExcelJS.Font>, center = false) => {
    line += 1;
    const cell = sheet.getCell(line, 1);
    writeCell(cell, text);
    if (font) cell.font = font;
    cell.alignment = { vertical: "top", wrapText: true, horizontal: center ? "center" : "left" };
    if (last > 1) sheet.mergeCells(line, 1, line, last);
    const total = columns.reduce((sum, column) => sum + column.width, 0);
    const lines = lineCount(text, total);
    if (lines > 1) sheet.getRow(line).height = 15 * lines;
  };

  banner(meta.school, { bold: true });
  banner(report.title, { bold: true, size: 14 }, true);
  for (const text of report.period) banner(text, undefined, true);
  if (spec.subtitle) banner(spec.subtitle, { bold: true }, true);
  banner(`Ngày xuất: ${formatDate(meta.date)}`, { italic: true }, true);
  line += 1;

  const tableRow = (values: CellInput[], style: "header" | "body" | "total") => {
    line += 1;
    const row = sheet.getRow(line);
    let lines = 1;
    columns.forEach((column, index) => {
      const value = values[index] ?? null;
      const cell = row.getCell(index + 1);
      writeCell(cell, value, column);
      cell.border = BORDER;
      cell.alignment = {
        vertical: style === "header" ? "middle" : "top",
        horizontal: style === "header" ? "center" : undefined,
        wrapText: true,
      };
      if (style !== "body") cell.font = { bold: true };
      if (style === "header") {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };
      }
      lines = Math.max(lines, lineCount(value, column.width));
    });
    if (lines > 1) row.height = 15 * lines;
  };

  tableRow(
    columns.map((column) => column.header),
    "header",
  );
  const headerRow = line;
  for (const values of spec.rows) tableRow(values, "body");
  if (spec.rows.length === 0) {
    banner("Không có dữ liệu.", { italic: true }, true);
    sheet.getCell(line, 1).border = BORDER;
  }
  if (spec.totals) tableRow(spec.totals, "total");
  if (spec.notes?.length) {
    line += 1;
    for (const note of spec.notes) banner(note, { italic: true });
  }

  sheet.views = [{ state: "frozen", ySplit: headerRow, xSplit: spec.frozenColumns ?? 0 }];
  sheet.pageSetup = {
    paperSize: 9, // A4
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: spec.onePage ? 1 : 0,
    horizontalCentered: true,
    printTitlesRow: `${headerRow}:${headerRow}`,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.2, footer: 0.3 },
  };
  sheet.headerFooter.oddFooter = "&CTrang &P/&N";
}

export async function buildWorkbook(report: ReportSpec, meta: ReportMeta): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const used = new Set<string>();
  for (const spec of report.sheets) {
    addSheet(workbook, report, spec, meta, sheetName(spec.name, used));
  }
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
