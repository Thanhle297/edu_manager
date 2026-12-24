/**
 * Đọc và kiểm tra các dòng của file nhập học sinh. Hàm thuần: nhận giá trị ô đã lấy ra khỏi file và
 * dữ liệu hiện có, trả về việc cần ghi hoặc danh sách lỗi theo dòng và cột.
 */
import { formatDate, isValidDate } from "@/domain";
import { normalizeForSearch } from "@/lib/text";

import { planEnrollment, type ExistingPeriod } from "./enrollment-rules";
import { LIMITS, MAX_IMPORT_ROWS, PHONE_PATTERN } from "./schemas";

export const IMPORT_COLUMNS = {
  code: "Mã học sinh",
  fullName: "Họ tên",
  birthDate: "Ngày sinh",
  gender: "Giới tính",
  className: "Lớp",
  parentPhone: "Điện thoại phụ huynh",
  boarding: "Bán trú (có/không)",
  mealRoom: "Phòng ăn",
  sleepRoom: "Phòng ngủ",
  dietNote: "Ghi chú ăn kiêng",
} as const;
type ColumnKey = keyof typeof IMPORT_COLUMNS;
const REQUIRED: ColumnKey[] = ["code", "fullName", "className"];

/** Thứ Hai đến thứ Sáu cho đăng ký tạo từ file, khi em chưa có đăng ký nào đang hiệu lực. */
export const DEFAULT_WEEKDAYS = [2, 3, 4, 5, 6];

/** Giá trị một ô: công thức đã đổi thành kết quả, chữ định dạng đã gộp thành chuỗi. */
export type CellValue = string | number | boolean | Date | CellError | null;

/** Ô không đọc được giá trị: lỗi công thức, hoặc công thức chưa lưu kết quả. */
export interface CellError {
  error: string;
}

export const isCellError = (value: CellValue): value is CellError =>
  typeof value === "object" && value !== null && "error" in value;

/** Mã học sinh so trùng không phân biệt hoa thường. */
export const codeKey = (code: string) => code.normalize("NFC").toUpperCase();

export interface SheetData {
  header: CellValue[];
  /** `row` là số dòng trong Excel. */
  rows: { row: number; cells: CellValue[] }[];
}

export interface ImportError {
  /** null là lỗi của cả file. */
  row: number | null;
  column: string | null;
  message: string;
}

export interface ImportContext {
  classes: { id: number; name: string }[];
  locations: { id: number; name: string; kind: "an" | "ngu" }[];
  students: { id: number; code: string; active: boolean }[];
  enrollments: (ExistingPeriod & {
    studentId: number;
    weekdays: number[];
    mealLocationId: number | null;
    sleepLocationId: number | null;
    dietNote: string | null;
  })[];
  /** Ngày bắt đầu của đăng ký bán trú tạo từ file. */
  fromDate: string;
  today: string;
}

export interface ImportRow {
  row: number;
  code: string;
  fullName: string;
  classId: number;
  className: string;
  /** Ô trống là null: tạo mới thì để trống, cập nhật thì giữ giá trị cũ. */
  birthDate: string | null;
  gender: "male" | "female" | null;
  parentPhone: string | null;
  /** null là tạo học sinh mới. */
  studentId: number | null;
  enrollment: {
    weekdays: number[];
    mealLocationId: number | null;
    sleepLocationId: number | null;
    dietNote: string | null;
    toDate: string | null;
    close: { id: number; toDate: string }[];
    /** Id đăng ký cùng ngày bắt đầu được cập nhật; null là thêm bản mới. */
    replace: number | null;
  } | null;
}

export interface ImportPlan {
  rows: ImportRow[];
  errors: ImportError[];
  warnings: string[];
}

const headerKey = (value: CellValue) =>
  normalizeForSearch(String(value ?? "").replace(/\(.*?\)/g, ""));

const COLUMN_BY_HEADER = new Map<string, ColumnKey>(
  Object.entries(IMPORT_COLUMNS).map(([key, label]) => [headerKey(label), key as ColumnKey]),
);

function textOf(value: CellValue): string {
  if (value === null || isCellError(value)) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).replace(/\s+/g, " ").trim();
}

const pad = (value: string | number, length = 2) => String(value).padStart(length, "0");

/** Nhận ô ngày của Excel hoặc chữ `dd/mm/yyyy`; trả `undefined` nếu không đọc được. */
export function parseBirthDate(value: CellValue): string | null | undefined {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return undefined;
    const date = value.toISOString().slice(0, 10);
    return isValidDate(date) ? date : undefined;
  }
  const text = textOf(value);
  if (!text) return null;
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  if (!match) return undefined;
  const date = `${match[3]}-${pad(match[2])}-${pad(match[1])}`;
  return isValidDate(date) ? date : undefined;
}

export function parsePhone(value: CellValue): string | null | undefined {
  // Ô kiểu số làm mất số 0 đầu của số di động 10 chữ số.
  const text =
    typeof value === "number" && Number.isInteger(value) && String(value).length === 9
      ? `0${value}`
      : textOf(value);
  if (!text) return null;
  return PHONE_PATTERN.test(text) ? text : undefined;
}

export function planImport(sheet: SheetData, context: ImportContext): ImportPlan {
  const errors: ImportError[] = [];
  const warnings: string[] = [];
  const rows: ImportRow[] = [];
  const fail = (row: number | null, column: ColumnKey | null, message: string) =>
    errors.push({ row, column: column ? IMPORT_COLUMNS[column] : null, message });
  const done = () => ({ rows: errors.length ? [] : rows, errors, warnings });

  const columns = new Map<ColumnKey, number>();
  sheet.header.forEach((cell, index) => {
    const title = textOf(cell);
    if (!title) return;
    const key = COLUMN_BY_HEADER.get(headerKey(cell));
    if (!key) warnings.push(`Bỏ qua cột không nhận ra: "${title.slice(0, 50)}".`);
    else if (columns.has(key)) fail(1, key, "Tiêu đề cột bị lặp.");
    else columns.set(key, index);
  });
  for (const key of REQUIRED) {
    if (!columns.has(key)) fail(1, key, "Thiếu cột này ở dòng tiêu đề.");
  }
  if (errors.length) return done();

  const dataRows = sheet.rows.filter((row) =>
    row.cells.some((cell) => isCellError(cell) || textOf(cell) !== ""),
  );
  if (dataRows.length === 0) fail(null, null, "File không có dòng học sinh nào.");
  if (dataRows.length > MAX_IMPORT_ROWS) {
    // `readSheet` dừng đọc khi vượt giới hạn nên không biết số dòng thật.
    const limit = MAX_IMPORT_ROWS.toLocaleString("vi-VN");
    fail(null, null, `File có hơn ${limit} dòng, tối đa ${limit} dòng.`);
  }
  if (errors.length) return done();

  const classByName = new Map(context.classes.map((item) => [normalizeForSearch(item.name), item]));
  const roomByName = new Map(
    context.locations.map((item) => [normalizeForSearch(item.name), item]),
  );
  const studentByCode = new Map(context.students.map((item) => [codeKey(item.code), item]));
  const enrollmentsOf = new Map<number, ImportContext["enrollments"]>();
  for (const item of context.enrollments) {
    const list = enrollmentsOf.get(item.studentId) ?? [];
    list.push(item);
    enrollmentsOf.set(item.studentId, list);
  }
  const seenCodes = new Map<string, number>();

  for (const { row, cells } of dataRows) {
    const before = errors.length;
    // Ô bị lỗi chỉ báo một lần, không kèm "chưa điền" hay "sai định dạng".
    const broken = new Map<ColumnKey, string>();
    for (const [key, index] of columns) {
      const cell = cells[index] ?? null;
      if (isCellError(cell)) broken.set(key, cell.error);
    }
    for (const [key, message] of broken) fail(row, key, message);
    const failCell = (key: ColumnKey, message: string) => {
      if (!broken.has(key)) fail(row, key, message);
    };
    const raw = (key: ColumnKey): CellValue => {
      const index = columns.get(key);
      return index === undefined || broken.has(key) ? null : (cells[index] ?? null);
    };

    const code = textOf(raw("code"));
    const existing = studentByCode.get(codeKey(code));
    if (!code) failCell("code", "Chưa có mã học sinh.");
    else if (code.length > LIMITS.code) failCell("code", "Mã quá dài.");
    else if (seenCodes.has(codeKey(code))) {
      failCell("code", `Mã "${code}" trùng với dòng ${seenCodes.get(codeKey(code))}.`);
    } else seenCodes.set(codeKey(code), row);

    const fullName = textOf(raw("fullName"));
    if (!fullName) failCell("fullName", "Chưa có họ tên.");
    else if (fullName.length > LIMITS.fullName) failCell("fullName", "Họ tên quá dài.");

    const birthDate = parseBirthDate(raw("birthDate"));
    if (birthDate === undefined) {
      failCell("birthDate", "Ngày không hợp lệ (cần ô ngày hoặc dạng dd/mm/yyyy).");
    } else if (birthDate && birthDate > context.today) {
      failCell("birthDate", "Ngày sinh không được sau hôm nay.");
    }

    const genderText = normalizeForSearch(textOf(raw("gender")));
    const gender = genderText === "nam" ? "male" : genderText === "nu" ? "female" : null;
    if (genderText && !gender) failCell("gender", "Chỉ nhận Nam hoặc Nữ.");

    const classText = textOf(raw("className"));
    const schoolClass = classByName.get(normalizeForSearch(classText));
    if (!classText) failCell("className", "Chưa có lớp.");
    else if (!schoolClass) failCell("className", `Không có lớp "${classText.slice(0, 30)}".`);

    const parentPhone = parsePhone(raw("parentPhone"));
    if (parentPhone === undefined) failCell("parentPhone", "Số điện thoại không hợp lệ.");

    const boardingText = normalizeForSearch(textOf(raw("boarding")));
    if (!["", "co", "khong"].includes(boardingText)) failCell("boarding", 'Chỉ nhận "có" hoặc "không".');
    const boards = boardingText === "co";

    const room = (key: "mealRoom" | "sleepRoom", kind: "an" | "ngu") => {
      const text = textOf(raw(key));
      if (!text) return null;
      const found = roomByName.get(normalizeForSearch(text));
      if (!found) failCell(key, `Không có phòng "${text.slice(0, 60)}".`);
      else if (found.kind !== kind) {
        failCell(key, `"${found.name}" không phải phòng ${kind === "an" ? "ăn" : "ngủ"}.`);
      }
      return found?.id ?? null;
    };
    const mealLocationId = room("mealRoom", "an");
    const sleepLocationId = room("sleepRoom", "ngu");
    const dietNote = textOf(raw("dietNote")) || null;
    if (dietNote && dietNote.length > LIMITS.dietNote) failCell("dietNote", "Ghi chú quá dài.");
    // Ô Bán trú bị lỗi thì chưa biết có đăng ký hay không.
    if (!boards && !broken.has("boarding")) {
      for (const key of ["mealRoom", "sleepRoom", "dietNote"] as const) {
        if (textOf(raw(key))) failCell(key, 'Chỉ điền khi cột Bán trú là "có".');
      }
    }

    const history = existing ? (enrollmentsOf.get(existing.id) ?? []) : [];
    // Đăng ký đang phủ ngày bắt đầu, bản mới nhất thắng.
    const current = history
      .filter(
        (item) =>
          item.fromDate <= context.fromDate &&
          (item.toDate === null || item.toDate >= context.fromDate),
      )
      .sort((a, b) => b.fromDate.localeCompare(a.fromDate) || b.id - a.id)[0];

    let enrollment: ImportRow["enrollment"] = null;
    if (boards) {
      // Ô trống giữ thông tin của đăng ký đang hiệu lực.
      const next = {
        weekdays: current?.weekdays ?? DEFAULT_WEEKDAYS,
        mealLocationId: mealLocationId ?? current?.mealLocationId ?? null,
        sleepLocationId: sleepLocationId ?? current?.sleepLocationId ?? null,
        dietNote: dietNote ?? current?.dietNote ?? null,
      };
      const unchanged =
        current &&
        current.mealLocationId === next.mealLocationId &&
        current.sleepLocationId === next.sleepLocationId &&
        current.dietNote === next.dietNote;
      if (unchanged && current.toDate !== null) {
        warnings.push(
          `Dòng ${row}: đăng ký bán trú của ${fullName} hết hạn ngày ${formatDate(current.toDate)}.`,
        );
      }
      if (!unchanged && errors.length === before) {
        // Đăng ký mới giữ ngày kết thúc của bản đang hiệu lực.
        const toDate = current?.toDate ?? null;
        const plan = planEnrollment(history, { fromDate: context.fromDate, toDate });
        if (plan.ok) enrollment = { ...next, toDate, close: plan.close, replace: plan.replace };
        else failCell("boarding", plan.reason);
      }
    } else if (current) {
      warnings.push(
        `Dòng ${row}: ${fullName} đang đăng ký bán trú; nhập file không hủy đăng ký này.`,
      );
    }
    if (existing && !existing.active) {
      warnings.push(`Dòng ${row}: ${fullName} đang ở trạng thái nghỉ học.`);
    }

    if (errors.length === before && schoolClass) {
      rows.push({
        row,
        code: existing?.code ?? code,
        fullName,
        classId: schoolClass.id,
        className: schoolClass.name,
        birthDate: birthDate ?? null,
        gender,
        parentPhone: parentPhone ?? null,
        studentId: existing?.id ?? null,
        enrollment,
      });
    }
  }
  return done();
}
