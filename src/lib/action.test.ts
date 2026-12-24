import { APIError } from "better-auth/api";
import { notFound, redirect } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ForbiddenError, UnauthenticatedError } from "@/server/authz";
import { ActionError, runAction } from "./action";

const fail = (error: unknown, messages?: Parameters<typeof runAction>[1]) =>
  runAction(() => {
    throw error;
  }, messages);

const sqlite = (code: string, message: string) =>
  new Error("query lỗi", { cause: Object.assign(new Error(message), { code }) });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runAction", () => {
  it("trả dữ liệu khi thành công", async () => {
    await expect(runAction(async () => 5)).resolves.toEqual({ ok: true, data: 5 });
  });

  it("đổi lỗi quyền thành thông báo", async () => {
    await expect(fail(new UnauthenticatedError())).resolves.toEqual({
      ok: false,
      message: "Bạn cần đăng nhập để tiếp tục.",
    });
    await expect(fail(new ForbiddenError("Cấm."))).resolves.toEqual({
      ok: false,
      message: "Cấm.",
    });
  });

  it("đổi lỗi Zod thành lỗi theo ô", async () => {
    const result = await runAction(() =>
      z.object({ name: z.string().min(1, "Chưa nhập tên.") }).parse({ name: "" }),
    );
    expect(result).toEqual({
      ok: false,
      message: "Chưa nhập tên.",
      fieldErrors: { name: "Chưa nhập tên." },
    });
  });

  it("giữ thông báo của ActionError", async () => {
    await expect(fail(new ActionError("Sai.", { a: "Sai." }))).resolves.toEqual({
      ok: false,
      message: "Sai.",
      fieldErrors: { a: "Sai." },
    });
  });

  it("thay thông báo tiếng Anh của Better Auth", async () => {
    const error = new APIError("BAD_REQUEST", {
      code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
      message: "User already exists.",
    });
    await expect(fail(error)).resolves.toMatchObject({
      ok: false,
      fieldErrors: { email: "Email này đã có tài khoản khác dùng." },
    });
  });

  it("nhận biết lỗi ràng buộc cơ sở dữ liệu", async () => {
    await expect(
      fail(sqlite("SQLITE_CONSTRAINT_UNIQUE", "UNIQUE"), { unique: "Trùng mã." }),
    ).resolves.toEqual({ ok: false, message: "Trùng mã." });
    const foreignKey = await fail(
      sqlite("SQLITE_CONSTRAINT_TRIGGER", "FOREIGN KEY constraint failed"),
    );
    expect(foreignKey).toMatchObject({ ok: false, message: expect.stringContaining("đang được") });
    await expect(fail(sqlite("SQLITE_CONSTRAINT_CHECK", "CHECK"))).resolves.toMatchObject({
      message: "Dữ liệu không hợp lệ.",
    });
    await expect(
      fail(sqlite("SQLITE_CONSTRAINT_TRIGGER", "edu:homeroom_requires_class")),
    ).resolves.toMatchObject({ message: "Nhiệm vụ chủ nhiệm cần chọn lớp." });
  });

  it("không lộ chi tiết lỗi lạ", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(fail(new Error("bí mật"))).resolves.toEqual({
      ok: false,
      message: "Có lỗi xảy ra. Vui lòng thử lại.",
    });
    expect(log).toHaveBeenCalledOnce();
  });

  it("để redirect và notFound đi qua", async () => {
    await expect(runAction(() => redirect("/x"))).rejects.toThrow("NEXT_REDIRECT");
    await expect(runAction(() => notFound())).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
  });
});
