/** Kiểm tra dữ liệu biểu mẫu danh mục, dùng chung cho trình duyệt và Server Action. */
import { z } from "zod";

import { isValidDate } from "@/domain";

export const GRADES = [6, 7, 8, 9] as const;
export const SESSION_LABELS = { S: "Sáng", C: "Chiều" } as const;
/** Trần chỉ để chống gõ nhầm; dạy vượt định mức vẫn hợp lệ. */
export const MAX_PERIODS = 60;

const INVALID = "Dữ liệu gửi lên không hợp lệ.";

/** Người dùng đã đồng ý ở hộp hỏi lại (xem `confirmation` trong `usage.ts`). */
export const confirmed = z.boolean(INVALID).optional();

export const id = z.int(INVALID).positive(INVALID);
/** `null` là thêm mới. */
export const optionalId = id.nullable();

export const requiredText = (label: string, max = 100) =>
  z
    .string(INVALID)
    .trim()
    .min(1, `Chưa nhập ${label}.`)
    .max(max, `Tối đa ${max} ký tự.`);

export const optionalText = (max = 100) =>
  z
    .union([z.string(), z.null()], INVALID)
    .transform((value) => value?.trim() || null)
    .pipe(z.string().max(max, `Tối đa ${max} ký tự.`).nullable());

/** Đọc số kiểu Việt Nam (`1,5`); trả `NaN` khi không phải số. */
export function parseNumber(value: string): number {
  const text = value.trim().replace(",", ".");
  return /^\d+(\.\d+)?$/.test(text) ? Number(text) : Number.NaN;
}

type NumberRule = { min: number; max: number; step: 0.5 | 1 };

export function numberProblem(value: number, { min, max, step }: NumberRule): string | null {
  if (Number.isNaN(value)) return "Hãy nhập một số.";
  if (value < min || value > max) {
    return `Nhập số từ ${String(min).replace(".", ",")} đến ${max}.`;
  }
  if (!Number.isInteger(value / step)) {
    return step === 1 ? "Hãy nhập số nguyên." : "Số tiết phải là bội số của 0,5.";
  }
  return null;
}

export const numberField = (rule: NumberRule) =>
  z.union([z.number(), z.string()], INVALID).transform((value, context) => {
    const number = typeof value === "number" ? value : parseNumber(value);
    const problem = numberProblem(number, rule);
    if (problem) {
      context.addIssue({ code: "custom", message: problem });
      return z.NEVER;
    }
    return number;
  });

export const periodsField = numberField({ min: 0, max: MAX_PERIODS, step: 0.5 });

const date = z.string(INVALID).refine(isValidDate, "Chưa chọn ngày hợp lệ.");
const time = z.string(INVALID).regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Giờ không hợp lệ.");

const endsAfterStart = {
  check: (value: { startDate: string; endDate: string }) => value.startDate <= value.endDate,
  params: { message: "Ngày kết thúc phải sau ngày bắt đầu.", path: ["endDate"] },
};

export const idSchema = z.object({ id }, INVALID);

export const createYearSchema = z
  .object(
    {
      name: requiredText("tên năm học", 30),
      startDate: date,
      endDate: date,
      firstEndDate: date,
      secondStartDate: date,
    },
    INVALID,
  )
  .refine(endsAfterStart.check, endsAfterStart.params);

export const updateYearSchema = z
  .object({ id, name: requiredText("tên năm học", 30), startDate: date, endDate: date }, INVALID)
  .refine(endsAfterStart.check, endsAfterStart.params);

export const semesterSchema = z
  .object(
    {
      id,
      startDate: date,
      endDate: date,
      weeks: numberField({ min: 1, max: 53, step: 1 }),
      standardPeriods: periodsField,
      confirmed,
    },
    INVALID,
  )
  .refine(endsAfterStart.check, endsAfterStart.params);

export const holidaySchema = z
  .object(
    {
      id: optionalId,
      schoolYearId: id,
      name: requiredText("tên ngày nghỉ"),
      fromDate: date,
      toDate: date,
      confirmed,
    },
    INVALID,
  )
  .refine((value) => value.fromDate <= value.toDate, {
    message: "Đến ngày phải từ Từ ngày trở đi.",
    path: ["toDate"],
  });

export const deleteHolidaySchema = z.object({ id, confirmed }, INVALID);

export const departmentSchema = z.object({ id: optionalId, name: requiredText("tên tổ") }, INVALID);

export const subjectSchema = z.object(
  {
    id: optionalId,
    code: requiredText("mã môn", 20).transform((value) => value.toUpperCase()),
    name: requiredText("tên môn"),
    shortName: requiredText("tên ngắn", 20),
    color: z.string(INVALID).regex(/^#[0-9a-fA-F]{6}$/, "Màu không hợp lệ."),
  },
  INVALID,
);

export const classSchema = z.object(
  {
    id: optionalId,
    schoolYearId: id,
    grade: z.int(INVALID).min(6, "Khối từ 6 đến 9.").max(9, "Khối từ 6 đến 9."),
    name: requiredText("tên lớp", 20),
    room: optionalText(30),
  },
  INVALID,
);

export const periodTimeSchema = z
  .object(
    {
      id: optionalId,
      session: z.enum(["S", "C"], "Buổi không hợp lệ."),
      period: numberField({ min: 1, max: 10, step: 1 }),
      startTime: time,
      endTime: time,
    },
    INVALID,
  )
  .refine((value) => value.startTime < value.endTime, {
    message: "Giờ kết thúc phải sau giờ bắt đầu.",
    path: ["endTime"],
  });

export const dutyTypeSchema = z.object(
  {
    id: optionalId,
    name: requiredText("tên kiêm nhiệm"),
    reduction: periodsField,
    isHomeroom: z.boolean(INVALID),
  },
  INVALID,
);

export const curriculumSchema = z.object(
  {
    schoolYearId: id,
    semesterNumber: z.union([z.literal(1), z.literal(2)], INVALID),
    cells: z
      .array(
        z.object({
          grade: z.int(INVALID).min(6, INVALID).max(9, INVALID),
          subjectId: id,
          /** `null` là khối đó không học môn này. */
          periods: numberField({ min: 0.5, max: MAX_PERIODS, step: 0.5 }).nullable(),
        }),
        INVALID,
      )
      .max(1000, INVALID),
  },
  INVALID,
);
