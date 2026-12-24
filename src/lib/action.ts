/**
 * Khung chung cho Server Action: mọi lỗi lường trước đổi thành thông báo tiếng Việt để hiện trên giao
 * diện; lỗi lạ chỉ ghi ở máy chủ.
 *
 *     export async function createX(input: unknown): Promise<ActionResult<{ id: number }>> {
 *       return runAction(async () => {
 *         await requireAdmin();           // luôn là dòng đầu tiên
 *         const data = schema.parse(input);
 *         ...
 *         return { id };
 *       });
 *     }
 */
import "server-only";
import { APIError } from "better-auth/api";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import {
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
  triggerViolation,
} from "@/db/errors";
import type { TriggerCode } from "@/db/triggers";
import { ForbiddenError, UnauthenticatedError } from "@/server/authz";

export type FieldErrors = Record<string, string>;

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; message: string; fieldErrors?: FieldErrors };

/** Lỗi nghiệp vụ có chủ đích: ném trong `runAction` để hiện đúng thông báo này. */
export class ActionError extends Error {
  constructor(
    message: string,
    readonly fieldErrors?: FieldErrors,
  ) {
    super(message);
    this.name = "ActionError";
  }
}

/** Thay thông báo mặc định của lỗi ràng buộc cơ sở dữ liệu cho hợp ngữ cảnh. */
export interface ActionMessages {
  unique?: string;
  foreignKey?: string;
  check?: string;
}

const GENERIC_MESSAGE = "Có lỗi xảy ra. Vui lòng thử lại.";

const TRIGGER_MESSAGES: Record<TriggerCode, string> = {
  homeroom_requires_class: "Nhiệm vụ chủ nhiệm cần chọn lớp.",
  class_only_for_homeroom: "Chỉ nhiệm vụ chủ nhiệm mới được gắn lớp.",
  duty_type_in_use: "Loại kiêm nhiệm đang có người giữ nên không đổi được.",
  slot_semester_mismatch: "Phân công và thời khóa biểu không cùng học kỳ.",
  substitution_slot_mismatch: "Lượt dạy thay không khớp với tiết trong thời khóa biểu.",
  slot_has_substitution: "Tiết này đã có người dạy thay. Hãy bỏ dạy thay trước khi đổi.",
};

/** Lỗi Better Auth trả bằng tiếng Anh được thay; các mã khác trong danh sách đã là tiếng Việt. */
const API_MESSAGES: Record<string, { message: string; field?: string }> = {
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: {
    message: "Email này đã có tài khoản khác dùng.",
    field: "email",
  },
  INVALID_EMAIL: { message: "Email không hợp lệ.", field: "email" },
  USER_NOT_FOUND: { message: "Tài khoản không tồn tại." },
  YOU_CANNOT_BAN_YOURSELF: { message: "Bạn không thể tự khóa tài khoản của mình." },
  PASSWORD_TOO_SHORT: { message: "Mật khẩu quá ngắn.", field: "password" },
  PASSWORD_TOO_LONG: { message: "Mật khẩu quá dài.", field: "password" },
};
const VIETNAMESE_API_CODES = new Set(["INVALID_ACCOUNT_DATA", "UNAUTHENTICATED", "FORBIDDEN"]);

function apiErrorResult(error: APIError): ActionResult<never> {
  const code = String(error.body?.code ?? "");
  const known = Object.hasOwn(API_MESSAGES, code) ? API_MESSAGES[code] : undefined;
  if (known) {
    const { message, field } = known;
    return { ok: false, message, ...(field ? { fieldErrors: { [field]: message } } : {}) };
  }
  if (VIETNAMESE_API_CODES.has(code) && error.body?.message) {
    return { ok: false, message: error.body.message };
  }
  console.error(error);
  return { ok: false, message: GENERIC_MESSAGE };
}

function toFailure(error: unknown, messages: ActionMessages): ActionResult<never> {
  if (error instanceof ActionError) {
    const { message, fieldErrors } = error;
    return { ok: false, message, ...(fieldErrors ? { fieldErrors } : {}) };
  }
  if (error instanceof UnauthenticatedError || error instanceof ForbiddenError) {
    return { ok: false, message: error.message };
  }
  if (error instanceof z.ZodError) {
    const fieldErrors: FieldErrors = {};
    for (const issue of error.issues) fieldErrors[issue.path.join(".")] ??= issue.message;
    return { ok: false, message: error.issues[0]?.message ?? GENERIC_MESSAGE, fieldErrors };
  }
  if (error instanceof APIError) return apiErrorResult(error);
  if (isUniqueViolation(error)) {
    return { ok: false, message: messages.unique ?? "Dữ liệu bị trùng với mục đã có." };
  }
  if (isForeignKeyViolation(error)) {
    return {
      ok: false,
      message:
        messages.foreignKey ??
        "Không thực hiện được vì mục này đang được dùng ở nơi khác hoặc mục liên quan không còn.",
    };
  }
  if (isCheckViolation(error)) {
    return { ok: false, message: messages.check ?? "Dữ liệu không hợp lệ." };
  }
  const trigger = triggerViolation(error);
  if (trigger) return { ok: false, message: TRIGGER_MESSAGES[trigger] };
  console.error(error);
  return { ok: false, message: GENERIC_MESSAGE };
}

export async function runAction<T>(
  run: () => T | Promise<T>,
  messages: ActionMessages = {},
): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (error) {
    // `redirect()`, `notFound()`... hoạt động bằng cách ném lỗi, phải để Next xử lý.
    unstable_rethrow(error);
    return toFailure(error, messages);
  }
}
