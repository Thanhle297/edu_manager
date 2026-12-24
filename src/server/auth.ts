import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getAuthoritativeSessionFromCtx } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { admin } from "better-auth/plugins/admin";
import { adminAc, userAc } from "better-auth/plugins/admin/access";
import { z } from "zod";
import { getDb, type Db } from "@/db/client";
import * as schema from "@/db/schema";
import { assertCanBlockUser, assertCanChangeUser, staffLinkProblem } from "./account-guard";
import {
  ForbiddenError,
  resolveActor,
  resolveAdmin,
  UnauthenticatedError,
  type Actor,
} from "./authz-core";

/** Số lần đăng nhập tối đa mỗi phút từ một địa chỉ IP, tính cả lần đúng lẫn lần sai. */
export const SIGN_IN_ATTEMPTS_PER_MINUTE = 30;
export const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

/** Khóa ký phiên. Thiếu khóa khi chạy thật thì ai cũng giả được phiên, nên dừng ngay. */
function authSecret(): string | undefined {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Thiếu BETTER_AUTH_SECRET. Tạo khóa bằng `openssl rand -base64 32` rồi đặt vào file .env trước khi chạy.",
    );
  }
  // Trên máy phát triển, Better Auth tự dùng khóa mặc định và in cảnh báo.
  return undefined;
}

/**
 * Danh sách duy nhất các endpoint được mở, kèm yêu cầu với người gọi. Endpoint khác trả 404, kể cả
 * endpoint mới mà bản Better Auth sau này thêm vào. Cố ý không mở:
 * - `/update-user`: người dùng tự đổi được tên thành "Ban giám hiệu" và ảnh thành liên kết lạ;
 * - `/admin/remove-user`: xóa phiên và mật khẩu xong mới gặp lỗi khóa ngoại; dùng khóa tài khoản;
 * - `/admin/impersonate-user`, `/admin/set-role` (đã có `/admin/update-user`), đăng ký, quên mật khẩu.
 */
const ENDPOINT_ACCESS: Record<string, "public" | "session" | "admin"> = {
  "/sign-in/email": "public",
  // Người bị khóa vẫn phải đăng xuất được.
  "/sign-out": "public",
  "/get-session": "public",
  "/change-password": "session",
  "/admin/list-users": "admin",
  "/admin/create-user": "admin",
  "/admin/update-user": "admin",
  "/admin/ban-user": "admin",
  "/admin/unban-user": "admin",
  "/admin/set-user-password": "admin",
  "/admin/revoke-user-sessions": "admin",
};

// Better Auth tự đổi `["id"]` thành `"id"`, nên phải đòi đúng kiểu chuỗi trước khi so sánh.
const userId = z.string("Tài khoản không hợp lệ.");
const accountFields = {
  name: z.string("Chưa nhập họ tên.").trim().min(1, "Chưa nhập họ tên.").max(100, "Họ tên quá dài."),
  email: z.email("Email không hợp lệ."),
  role: z.enum(schema.USER_ROLES, "Vai trò không hợp lệ."),
  staffId: z.int("Nhân sự không hợp lệ.").positive("Nhân sự không hợp lệ.").nullable(),
};
// `strictObject` chặn các trường mà Better Auth sẽ ghi thẳng vào bảng: image, banned, createdAt...
const createUserBody = z.strictObject({
  email: accountFields.email,
  name: accountFields.name,
  role: accountFields.role.optional(),
  password: z
    .string("Chưa nhập mật khẩu.")
    .min(MIN_PASSWORD_LENGTH, `Mật khẩu cần ít nhất ${MIN_PASSWORD_LENGTH} ký tự.`)
    .max(MAX_PASSWORD_LENGTH, "Mật khẩu quá dài."),
  data: z.strictObject({ staffId: accountFields.staffId }).partial().optional(),
});
const updateUserBody = z.strictObject({
  userId,
  data: z.strictObject(accountFields).partial(),
});
const targetUserBody = z.looseObject({ userId });

function parseBody<T>(bodySchema: z.ZodType<T>, body: unknown): T {
  const result = bodySchema.safeParse(body);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  throw badRequest(
    issue.code === "unrecognized_keys"
      ? `Không được đặt trường: ${issue.keys.join(", ")}.`
      : issue.message,
  );
}

function badRequest(message: string): APIError {
  return new APIError("BAD_REQUEST", { message, code: "INVALID_ACCOUNT_DATA" });
}

/** Chạy một hàm kiểm tra quyền, đổi lỗi của `authz-core` thành mã 401/403 của Better Auth. */
function check<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      throw new APIError("UNAUTHORIZED", { message: error.message, code: "UNAUTHENTICATED" });
    }
    if (error instanceof ForbiddenError) {
      throw new APIError("FORBIDDEN", { message: error.message, code: "FORBIDDEN" });
    }
    throw error;
  }
}

/** Kiểm tra nội dung yêu cầu quản trị. `actor` là `null` khi script gọi thẳng, không qua request. */
function checkAdminRequest(db: Db, path: string, body: unknown, actor: Actor | null): void {
  if (path === "/admin/list-users") return;
  if (path === "/admin/create-user") {
    const { data } = parseBody(createUserBody, body);
    const problem = data?.staffId ? staffLinkProblem(db, data.staffId) : null;
    if (problem) throw badRequest(problem);
    return;
  }
  if (path === "/admin/update-user") {
    const { userId, data } = parseBody(updateUserBody, body);
    const problem = data.staffId ? staffLinkProblem(db, data.staffId, userId) : null;
    if (problem) throw badRequest(problem);
    if (actor) check(() => assertCanChangeUser(db, actor, userId, data));
    return;
  }
  const { userId } = parseBody(targetUserBody, body);
  if (path === "/admin/ban-user" && actor) check(() => assertCanBlockUser(db, actor, userId));
}

/** Tạo Better Auth trên một cơ sở dữ liệu cụ thể; test và script truyền kết nối riêng. */
export function createAuth(db: Db) {
  return betterAuth({
    appName: process.env.SCHOOL_NAME || "Quản lý phân công giảng dạy",
    baseURL: process.env.BETTER_AUTH_URL || undefined,
    secret: authSecret(),
    // Không bật `transaction`: better-sqlite3 chạy đồng bộ, không nhận transaction bất đồng bộ.
    database: drizzleAdapter(db, { provider: "sqlite", schema }),
    emailAndPassword: {
      enabled: true,
      // Chỉ BGH tạo tài khoản, qua `auth.api.createUser` của plugin admin.
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
    },
    user: {
      additionalFields: {
        // `input: false`: client không tự gắn mình vào nhân sự khác.
        staffId: { type: "number", required: false, input: false },
      },
    },
    rateLimit: {
      enabled: true,
      customRules: {
        // Cả trường thường chung một địa chỉ IP và cùng đăng nhập đầu giờ, tính cả lần đúng.
        "/sign-in/email": { window: 60, max: SIGN_IN_ATTEMPTS_PER_MINUTE },
      },
    },
    advanced: {
      // Web chạy sau proxy ngược trên cùng máy: lấy địa chỉ do proxy ghi (bên phải chuỗi
      // `X-Forwarded-For`), phần client tự chèn bên trái không có tác dụng. Vì vậy Next chỉ được
      // nghe ở 127.0.0.1 (xem script `start`), không mở thẳng ra mạng.
      ipAddress: { trustedProxies: ["127.0.0.1", "::1"] },
    },
    hooks: {
      /**
       * Better Auth chỉ xét `role` trong phiên. Hook này chạy trước mọi endpoint (gọi qua HTTP lẫn
       * `auth.api`) và áp dụng cùng quy tắc với `requireAdmin()`: đọc lại vai trò, trạng thái khóa
       * và trạng thái nhân sự từ cơ sở dữ liệu.
       */
      before: createAuthMiddleware(async (ctx) => {
        const access = Object.hasOwn(ENDPOINT_ACCESS, ctx.path) ? ENDPOINT_ACCESS[ctx.path] : null;
        if (!access) {
          throw new APIError("NOT_FOUND", { message: "Chức năng này không được mở." });
        }
        if (ctx.path === "/get-session" && ctx.request) {
          // Trình duyệt hỏi phiên: người bị khóa nhận 403 thay vì một phiên trông như còn dùng được.
          // `requireAdmin()` gọi qua `auth.api` (không có request) và tự kiểm tra sau đó.
          const session = await getAuthoritativeSessionFromCtx(ctx);
          if (session) check(() => resolveActor(db, session));
          return;
        }
        if (access === "public") return;

        // Script trên máy chủ gọi `auth.api.createUser({ body })` không kèm request hay headers.
        // Các endpoint quản trị khác vẫn tự từ chối khi không có phiên.
        const isTrustedCall = !ctx.request && !ctx.headers;
        let actor: Actor | null = null;
        if (!isTrustedCall) {
          const session = await getAuthoritativeSessionFromCtx(ctx);
          actor = check(() =>
            access === "admin" ? resolveAdmin(db, session) : resolveActor(db, session),
          );
        }
        if (access === "admin") checkAdminRequest(db, ctx.path, ctx.body, actor);
      }),
    },
    databaseHooks: {
      session: {
        create: {
          // Đăng nhập và mọi cách tạo phiên khác: từ chối người bị khóa hoặc đã ngừng hoạt động.
          before: async (session) => {
            check(() => resolveActor(db, { user: { id: session.userId } }));
          },
        },
      },
    },
    plugins: [
      admin({
        defaultRole: "teacher",
        adminRoles: ["admin"],
        roles: { admin: adminAc, teacher: userAc },
        bannedUserMessage: "Tài khoản đã bị khóa. Vui lòng liên hệ Ban giám hiệu.",
      }),
      // Phải đứng cuối để cookie đặt trong Server Action được ghi lại.
      nextCookies(),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type AuthSession = Auth["$Infer"]["Session"];

let instance: Auth | undefined;

/** Better Auth của web. Khởi tạo khi dùng lần đầu để `next build` không cần khóa hay file dữ liệu. */
export function getAuth(): Auth {
  instance ??= createAuth(getDb());
  return instance;
}
