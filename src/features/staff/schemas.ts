/** Kiểm tra dữ liệu biểu mẫu nhân sự, dùng chung cho trình duyệt và Server Action. */
import { z } from "zod";

import {
  confirmed,
  id,
  optionalId,
  optionalText,
  periodsField,
  requiredText,
} from "@/features/catalog/schemas";

export const STAFF_KIND_LABELS = { teacher: "Giáo viên", boarding: "Bảo mẫu" } as const;

const INVALID = "Dữ liệu gửi lên không hợp lệ.";

export const staffSchema = z.object(
  {
    id: optionalId,
    code: requiredText("mã nhân sự", 20).transform((value) => value.toUpperCase()),
    fullName: requiredText("họ tên"),
    kind: z.enum(["teacher", "boarding"], "Loại nhân sự không hợp lệ."),
    departmentId: optionalId,
    email: optionalText().pipe(z.email("Email không hợp lệ.").nullable()),
    phone: optionalText(20).pipe(
      z
        .string()
        .regex(/^\+?[0-9 .-]{8,}$/, "Số điện thoại không hợp lệ.")
        .nullable(),
    ),
    subjectIds: z.array(id, INVALID).max(100, INVALID),
    confirmed,
  },
  INVALID,
);

export const addDutySchema = z.object(
  {
    staffId: id,
    semesterId: id,
    dutyTypeId: z.int("Chưa chọn nhiệm vụ.").positive("Chưa chọn nhiệm vụ."),
    classId: optionalId,
    confirmed,
  },
  INVALID,
);

export const removeDutySchema = z.object({ id, staffId: id }, INVALID);

export const quotaSchema = z.object(
  {
    staffId: id,
    semesterId: id,
    /** Để trống là dùng định mức chung của học kỳ. */
    standardPeriods: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? null : value),
      periodsField.nullable(),
    ),
  },
  INVALID,
);

export const staffIdSchema = z.object({ staffId: id }, INVALID);
