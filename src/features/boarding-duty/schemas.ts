import { z } from "zod";

import { isValidDate, weekdayOf, type DutyStatus } from "@/domain";

export const BOARDING_KIND_LABELS = { an: "Ăn", ngu: "Ngủ" } as const;
export type Kind = keyof typeof BOARDING_KIND_LABELS;

export const DUTY_STATUS_LABELS: Record<DutyStatus, string> = {
  planned: "Chưa xác nhận",
  done: "Đã trực",
  absent: "Vắng",
};

export function formatVnd(amount: number): string {
  return `${new Intl.NumberFormat("vi-VN").format(amount)} đ`;
}

/** Chỉ nhận năm 2000-2100 từ URL, để phép cộng ngày, tháng không ra ngoài khoảng hỗ trợ. */
export function inSupportedYears(value: string): boolean {
  const year = Number(value.slice(0, 4));
  return year >= 2000 && year <= 2100;
}

const id = z.number().int().positive();
const date = z.string().refine(isValidDate, "Ngày không hợp lệ.");
/** Lịch trực chỉ xếp từ thứ Hai đến thứ Bảy. */
const schoolDate = date.refine(
  (value) => !isValidDate(value) || weekdayOf(value) !== 8,
  "Lịch trực không xếp vào Chủ nhật.",
);
const kind = z.enum(["an", "ngu"], "Chọn loại ăn hoặc ngủ.");
const name = z.string().trim().min(1, "Chưa nhập tên.").max(100, "Tên quá dài.");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Giờ không hợp lệ (HH:MM).");

export const locationSchema = z.object({
  id: id.nullable(),
  name,
  kind,
  capacity: z
    .number("Nhập sức chứa.")
    .int("Sức chứa là số nguyên.")
    .min(1, "Sức chứa ít nhất là 1.")
    .max(10_000, "Sức chứa quá lớn."),
});
export type LocationValues = z.infer<typeof locationSchema>;

export const shiftSchema = z
  .object({
    id: id.nullable(),
    name,
    kind,
    startTime: time,
    endTime: time,
    rateVnd: z
      .number("Nhập đơn giá.")
      .int("Đơn giá là số nguyên (đồng).")
      .min(0, "Đơn giá không được âm.")
      .max(100_000_000, "Đơn giá quá lớn."),
  })
  .refine((value) => value.startTime < value.endTime, {
    path: ["endTime"],
    message: "Giờ kết thúc phải sau giờ bắt đầu.",
  });
export type ShiftValues = z.infer<typeof shiftSchema>;

export const idSchema = z.object({ id });
export const cellSchema = z.object({ date: schoolDate, shiftId: id, locationId: id });
export const addDutySchema = cellSchema.extend({ staffId: id });
const status = z.enum(["planned", "done", "absent"]);
// `expected` là trạng thái giao diện đang thấy, để trang cũ không ghi đè thay đổi của người khác.
export const removeDutySchema = z.object({ id, expected: status });
export const dutyStatusSchema = z.object({ dutyId: id, status, expected: status });
export const dayStatusSchema = z.object({
  date,
  status,
  expected: z.array(z.object({ id, status })),
});
export const weekSchema = z.object({ week: date });
