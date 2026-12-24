import { getAuthTables } from "better-auth/db";
import { eq, getTableColumns } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { SEED_ACCOUNTS } from "@/db/seed-accounts";
import { createTestDb, type TestDb } from "@/db/test-db";
import { createAuth, SIGN_IN_ATTEMPTS_PER_MINUTE, type Auth } from "./auth";
import { createTestAccounts, insertTestAccounts } from "./test-accounts";

const ORIGIN = "http://localhost:3000";

let test: TestDb;
let auth: Auth;
let nextIp = 1;

beforeAll(async () => {
  vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
  vi.stubEnv("BETTER_AUTH_SECRET", "khoa-chi-dung-trong-unit-test-0123456789-abcdef");
  test = createTestDb({ seed: true });
  await insertTestAccounts(test.db);
  auth = createAuth(test.db);
});
afterAll(() => {
  vi.unstubAllEnvs();
  test.cleanup();
});

/** Gọi qua HTTP như trình duyệt. Mỗi lần dùng một IP riêng để không vướng giới hạn đăng nhập. */
function call(
  path: string,
  body?: unknown,
  { cookie, ip = `10.0.0.${nextIp++}` }: { cookie?: string; ip?: string } = {},
) {
  return auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        "x-forwarded-for": ip,
        ...(cookie ? { cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

async function signIn(account: { email: string; password: string }): Promise<string> {
  const response = await call("/sign-in/email", {
    email: account.email,
    password: account.password,
  });
  expect(response.status).toBe(200);
  return response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
}

const userByEmail = (email: string) =>
  test.db.select().from(schema.user).where(eq(schema.user.email, email)).get();
const staffIdOf = (code: string) =>
  test.db.select().from(schema.staff).where(eq(schema.staff.code, code)).get()!.id;

it("schema Drizzle có đủ bảng và trường mà Better Auth cần", () => {
  const drizzleTables: Record<string, Parameters<typeof getTableColumns>[0]> = {
    user: schema.user,
    session: schema.session,
    account: schema.account,
    verification: schema.verification,
  };
  const expected = getAuthTables(auth.options);
  expect(Object.keys(expected).toSorted()).toEqual(Object.keys(drizzleTables).toSorted());
  for (const [name, { fields }] of Object.entries(expected)) {
    expect(Object.keys(getTableColumns(drizzleTables[name]))).toEqual(
      expect.arrayContaining(["id", ...Object.keys(fields)]),
    );
  }
});

describe("tài khoản thử", () => {
  it("gồm 1 admin và 2 GV, gắn đúng nhân sự", () => {
    expect(test.db.select().from(schema.user).all()).toHaveLength(3);
    expect(userByEmail(SEED_ACCOUNTS.admin.email)).toMatchObject({ role: "admin", staffId: null });
    expect(userByEmail(SEED_ACCOUNTS.homeroomTeacher.email)).toMatchObject({
      role: "teacher",
      staffId: staffIdOf("GV01"),
    });
    expect(userByEmail(SEED_ACCOUNTS.dutyTeacher.email)).toMatchObject({
      role: "teacher",
      staffId: staffIdOf("GV12"),
    });
  });

  it("lưu mật khẩu dạng băm", () => {
    const passwords = test.db.select().from(schema.account).all().map((row) => row.password);
    expect(passwords).toHaveLength(3);
    for (const { password } of Object.values(SEED_ACCOUNTS)) {
      expect(passwords.some((stored) => !stored || stored.includes(password))).toBe(false);
    }
  });

  it("createTestAccounts từ chối cơ sở dữ liệu ngoài data/dev.db và data/e2e-<số>.db", async () => {
    await expect(createTestAccounts(test.db)).rejects.toThrow("Từ chối");
    expect(test.db.select().from(schema.user).all()).toHaveLength(3);
  });
});

describe("tự đăng ký", () => {
  it("bị từ chối, kể cả khi kèm role và staffId", async () => {
    const body = { email: "la@example.com", password: "mat-khau-thu-1", name: "Người lạ" };
    for (const extra of [{}, { role: "admin", staffId: staffIdOf("GV02") }]) {
      const response = await call("/sign-up/email", { ...body, ...extra });
      expect(response.status).toBeGreaterThanOrEqual(400);
    }
    expect(userByEmail(body.email)).toBeUndefined();
  });
});

describe("endpoint", () => {
  const OPEN = [
    "/admin/ban-user",
    "/admin/create-user",
    "/admin/list-users",
    "/admin/revoke-user-sessions",
    "/admin/set-user-password",
    "/admin/unban-user",
    "/admin/update-user",
    "/change-password",
    "/get-session",
    "/sign-in/email",
    "/sign-out",
  ];

  it("chỉ mở đúng danh sách; mọi endpoint khác trả 404 kể cả với admin", async () => {
    const cookie = await signIn(SEED_ACCOUNTS.admin);
    const before = test.db.select().from(schema.user).all();
    const { id: userId } = userByEmail(SEED_ACCOUNTS.homeroomTeacher.email)!;
    const open: string[] = [];
    const endpoints = Object.values(auth.api) as unknown as {
      path?: string;
      options: { method: string | string[] };
    }[];
    for (const { path, options } of endpoints) {
      // `/sign-out` làm mất phiên đang dùng nên thử riêng ở dưới.
      if (!path || path === "/sign-out") continue;
      const isGet = [options.method].flat().includes("GET");
      const url = path.replace(/:\w+/, "x");
      // Nội dung thiếu trường nên endpoint đang mở cũng chỉ trả lỗi 4xx, không ghi gì.
      const response = await call(url, isGet ? undefined : { userId }, { cookie });
      if (response.status !== 404) open.push(path);
      else expect(await response.json()).toMatchObject({ message: "Chức năng này không được mở." });
      if (path === "/admin/ban-user") {
        await call("/admin/unban-user", { userId }, { cookie });
      }
    }
    expect((await call("/sign-out", {}, { cookie })).status).toBe(200);
    expect([...open, "/sign-out"].toSorted()).toEqual(OPEN);
    // Khóa rồi mở khóa ở trên có đổi hai cột này.
    const strip = (rows: typeof before) =>
      rows.map((row) => ({ ...row, updatedAt: null, banReason: null }));
    expect(strip(test.db.select().from(schema.user).all())).toEqual(strip(before));
  });

  it("không xóa dở dang tài khoản qua remove-user", async () => {
    const cookie = await signIn(SEED_ACCOUNTS.admin);
    const { id: userId } = userByEmail(SEED_ACCOUNTS.homeroomTeacher.email)!;
    expect((await call("/admin/remove-user", { userId }, { cookie })).status).toBe(404);
    await signIn(SEED_ACCOUNTS.homeroomTeacher);
  });

  it("GV không tự đổi được tên, ảnh, role, staffId", async () => {
    const { email } = SEED_ACCOUNTS.homeroomTeacher;
    const cookie = await signIn(SEED_ACCOUNTS.homeroomTeacher);
    const before = userByEmail(email);
    for (const change of [
      { name: "Ban giám hiệu" },
      { image: "javascript:alert(1)" },
      { role: "admin" },
      { staffId: staffIdOf("GV02") },
    ]) {
      expect((await call("/update-user", change, { cookie })).status).toBe(404);
    }
    expect(userByEmail(email)).toEqual(before);
  });
});

/** Gọi mọi endpoint quản trị, mỗi endpoint với nội dung hợp lệ. */
function adminRequests(userId: string): [path: string, body?: unknown][] {
  return [
    ["/admin/list-users"],
    ["/admin/create-user", { email: "moi@example.com", password: "mat-khau-thu-1", name: "Mới", role: "admin" }],
    ["/admin/update-user", { userId, data: { role: "admin" } }],
    ["/admin/ban-user", { userId }],
    ["/admin/unban-user", { userId }],
    ["/admin/set-user-password", { userId, newPassword: "mat-khau-moi-1" }],
    ["/admin/revoke-user-sessions", { userId }],
  ];
}

describe("quyền gọi API quản trị", () => {
  const staffActive = (code: string, active: boolean) =>
    test.db.update(schema.staff).set({ active }).where(eq(schema.staff.code, code)).run();
  const updateAdmin = (values: Partial<typeof schema.user.$inferInsert>) =>
    test.db
      .update(schema.user)
      .set(values)
      .where(eq(schema.user.email, SEED_ACCOUNTS.admin.email))
      .run();
  const snapshot = () => ({
    users: test.db.select().from(schema.user).all(),
    passwords: test.db.select().from(schema.account).all().map((row) => row.password),
  });

  async function expectAllRejected(cookie: string | undefined, status: number) {
    const { id } = userByEmail(SEED_ACCOUNTS.homeroomTeacher.email)!;
    const before = snapshot();
    for (const [path, body] of adminRequests(id)) {
      const response = await call(path, body, { cookie });
      expect([path, response.status]).toEqual([path, status]);
    }
    expect(snapshot()).toEqual(before);
  }

  it("từ chối người chưa đăng nhập và GV", async () => {
    await expectAllRejected(undefined, 401);
    await expectAllRejected(await signIn(SEED_ACCOUNTS.homeroomTeacher), 403);
  });

  it("từ chối admin bị khóa thẳng trong cơ sở dữ liệu dù còn cookie", async () => {
    const cookie = await signIn(SEED_ACCOUNTS.admin);
    updateAdmin({ banned: true });
    try {
      await expectAllRejected(cookie, 403);
      const change = { currentPassword: SEED_ACCOUNTS.admin.password, newPassword: "mat-khau-moi-1" };
      expect((await call("/change-password", change, { cookie })).status).toBe(403);
      expect((await call("/get-session", undefined, { cookie })).status).toBe(403);
      expect((await call("/sign-out", {}, { cookie })).status).toBe(200);
    } finally {
      updateAdmin({ banned: false });
    }
  });

  it("từ chối admin có nhân sự ngừng hoạt động hoặc vừa bị hạ quyền", async () => {
    updateAdmin({ staffId: staffIdOf("GV18") });
    const cookie = await signIn(SEED_ACCOUNTS.admin);
    expect((await call("/admin/list-users", undefined, { cookie })).status).toBe(200);
    staffActive("GV18", false);
    try {
      await expectAllRejected(cookie, 403);
      expect((await call("/get-session", undefined, { cookie })).status).toBe(403);
    } finally {
      staffActive("GV18", true);
      updateAdmin({ staffId: null });
    }
    updateAdmin({ role: "teacher" });
    try {
      await expectAllRejected(cookie, 403);
    } finally {
      updateAdmin({ role: "admin" });
    }
  });

  it("nhân sự ngừng hoạt động không đăng nhập mới được", async () => {
    const { email, password } = SEED_ACCOUNTS.homeroomTeacher;
    const sessions = () => test.db.select().from(schema.session).all().length;
    staffActive("GV01", false);
    try {
      const before = sessions();
      const response = await call("/sign-in/email", { email, password });
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        message: expect.stringContaining("ngừng hoạt động"),
      });
      expect(response.headers.getSetCookie().join()).not.toMatch(/session_token=[^;]/);
      expect(sessions()).toBe(before);
    } finally {
      staffActive("GV01", true);
    }
    await signIn(SEED_ACCOUNTS.homeroomTeacher);
  });

  it("gọi auth.api với headers của người không đủ quyền cũng bị chặn", async () => {
    const headers = new Headers({ cookie: await signIn(SEED_ACCOUNTS.homeroomTeacher) });
    await expect(auth.api.listUsers({ headers, query: {} })).rejects.toMatchObject({
      statusCode: 403,
    });
  });
});

describe("admin", () => {
  it("tạo được tài khoản GV gắn nhân sự dù đã tắt tự đăng ký, và GV đăng nhập được", async () => {
    const cookie = await signIn(SEED_ACCOUNTS.admin);
    const teacher = { email: "GV05@example.com", password: "mat-khau-thu-1", name: "GV 05" };
    const response = await call(
      "/admin/create-user",
      { ...teacher, data: { staffId: staffIdOf("GV05") } },
      { cookie },
    );
    expect(response.status).toBe(200);
    expect(userByEmail("gv05@example.com")).toMatchObject({
      role: "teacher",
      banned: false,
      staffId: staffIdOf("GV05"),
    });
    await signIn(teacher);
  });

  it("sửa được tên, email, vai trò, nhân sự; đặt lại mật khẩu và thu hồi phiên", async () => {
    const cookie = await signIn(SEED_ACCOUNTS.admin);
    const created = await auth.api.createUser({
      body: { email: "sua@example.com", password: "mat-khau-thu-1", name: "Trước khi sửa" },
    });
    const userId = created.user.id;
    const data = {
      name: "Sau khi sửa",
      email: "da-sua@example.com",
      role: "admin",
      staffId: staffIdOf("GV07"),
    };
    expect((await call("/admin/update-user", { userId, data }, { cookie })).status).toBe(200);
    expect(userByEmail(data.email)).toMatchObject(data);
    const newPassword = "mat-khau-moi-1";
    expect((await call("/admin/set-user-password", { userId, newPassword }, { cookie })).status).toBe(200);
    const session = await signIn({ email: data.email, password: newPassword });
    expect((await call("/admin/revoke-user-sessions", { userId }, { cookie })).status).toBe(200);
    expect((await call("/admin/list-users", undefined, { cookie: session })).status).toBe(401);
    // Bỏ gắn nhân sự và hạ quyền lại để không ảnh hưởng các test đếm admin.
    const undo = { role: "teacher", staffId: null };
    expect((await call("/admin/update-user", { userId, data: undo }, { cookie })).status).toBe(200);
  });

  it("dữ liệu tài khoản sai bị từ chối bằng lỗi 400 tiếng Việt", async () => {
    const cookie = await signIn(SEED_ACCOUNTS.admin);
    const { id: userId } = userByEmail(SEED_ACCOUNTS.homeroomTeacher.email)!;
    const base = { email: "sai@example.com", password: "mat-khau-thu-1", name: "Sai" };
    const before = test.db.select().from(schema.user).all();
    const cases: [path: string, body: unknown, message: string][] = [
      ["/admin/create-user", { ...base, password: "ngan" }, "ít nhất 8 ký tự"],
      ["/admin/create-user", { email: base.email, name: "Thiếu" }, "Chưa nhập mật khẩu"],
      ["/admin/create-user", { ...base, role: ["admin", "teacher"] }, "Vai trò"],
      ["/admin/create-user", { ...base, data: { image: "javascript:alert(1)" } }, "image"],
      ["/admin/create-user", { ...base, data: { role: "admin" } }, "role"],
      ["/admin/create-user", { ...base, data: { staffId: staffIdOf("GV01") } }, "đã có tài khoản khác"],
      ["/admin/create-user", { ...base, data: { staffId: 9999 } }, "không tồn tại"],
      ["/admin/update-user", { userId, data: { image: "javascript:alert(1)" } }, "image"],
      ["/admin/update-user", { userId, data: { banned: true } }, "banned"],
      ["/admin/update-user", { userId, data: { staffId: staffIdOf("GV12") } }, "đã có tài khoản khác"],
      ["/admin/ban-user", { userId: [userId] }, "Tài khoản không hợp lệ"],
    ];
    for (const [path, body, message] of cases) {
      const response = await call(path, body, { cookie });
      expect([message, response.status]).toEqual([message, 400]);
      expect(((await response.json()) as { message: string }).message).toContain(message);
    }
    expect(test.db.select().from(schema.user).all()).toEqual(before);
  });

  it("khóa tài khoản thì xóa phiên và không cho đăng nhập lại", async () => {
    const cookie = await signIn(SEED_ACCOUNTS.admin);
    await signIn(SEED_ACCOUNTS.dutyTeacher);
    const { id: userId } = userByEmail(SEED_ACCOUNTS.dutyTeacher.email)!;
    const sessions = () =>
      test.db.select().from(schema.session).where(eq(schema.session.userId, userId)).all();
    expect(sessions().length).toBeGreaterThan(0);

    expect((await call("/admin/ban-user", { userId }, { cookie })).status).toBe(200);
    expect(sessions()).toEqual([]);
    const response = await call("/sign-in/email", {
      email: SEED_ACCOUNTS.dutyTeacher.email,
      password: SEED_ACCOUNTS.dutyTeacher.password,
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ message: expect.stringContaining("bị khóa") });

    expect((await call("/admin/unban-user", { userId }, { cookie })).status).toBe(200);
    await signIn(SEED_ACCOUNTS.dutyTeacher);
  });

  it("khóa có thời hạn: hết hạn thì đăng nhập lại được", async () => {
    const { email } = SEED_ACCOUNTS.dutyTeacher;
    test.db
      .update(schema.user)
      .set({ banned: true, banExpires: new Date(Date.now() - 1000) })
      .where(eq(schema.user.email, email))
      .run();
    await signIn(SEED_ACCOUNTS.dutyTeacher);
    expect(userByEmail(email)).toMatchObject({ banned: false, banExpires: null });
  });

  it("đổi mật khẩu của mình", async () => {
    const account = { email: "gv05@example.com", password: "mat-khau-thu-1" };
    const cookie = await signIn(account);
    const body = { currentPassword: account.password, newPassword: "mat-khau-moi-2" };
    expect((await call("/change-password", body)).status).toBe(401);
    expect((await call("/change-password", body, { cookie })).status).toBe(200);
    await signIn({ ...account, password: body.newPassword });
  });
});

describe("admin cuối cùng", () => {
  const update = (cookie: string, userId: string, data: unknown) =>
    call("/admin/update-user", { userId, data }, { cookie });

  it("không tự khóa mình; không hạ quyền khi không còn admin nào khác dùng được", async () => {
    const cookie = await signIn(SEED_ACCOUNTS.admin);
    const { id: userId } = userByEmail(SEED_ACCOUNTS.admin.email)!;
    const { user: second } = await auth.api.createUser({
      body: { email: "bgh2@example.com", password: "mat-khau-thu-1", name: "BGH 2", role: "admin" },
    });
    const setSecond = (values: Partial<typeof schema.user.$inferInsert>) =>
      test.db.update(schema.user).set(values).where(eq(schema.user.id, second.id)).run();

    expect((await call("/admin/ban-user", { userId }, { cookie })).status).toBe(403);
    // Tài khoản thứ hai tồn tại nhưng không dùng được, nên không tính.
    setSecond({ banned: true });
    expect((await update(cookie, userId, { role: "teacher" })).status).toBe(403);
    setSecond({ banned: false, staffId: staffIdOf("GV19") });
    test.db.update(schema.staff).set({ active: false }).where(eq(schema.staff.code, "GV19")).run();
    expect((await update(cookie, userId, { role: "teacher" })).status).toBe(403);
    // Tự gắn vào nhân sự đã ngừng hoạt động cũng là tự khóa mình.
    setSecond({ staffId: null });
    const linked = await update(cookie, userId, { staffId: staffIdOf("GV19") });
    expect(linked.status).toBe(403);
    expect(userByEmail(SEED_ACCOUNTS.admin.email)).toMatchObject({ role: "admin", staffId: null });
    // Đổi tên thì không ảnh hưởng.
    expect((await update(cookie, userId, { name: SEED_ACCOUNTS.admin.name })).status).toBe(200);

    // Còn admin thứ hai dùng được thì cho phép; người thứ hai trả lại quyền.
    expect((await update(cookie, userId, { role: "teacher" })).status).toBe(200);
    const secondCookie = await signIn({ email: "bgh2@example.com", password: "mat-khau-thu-1" });
    expect((await update(secondCookie, second.id, { role: "teacher" })).status).toBe(403);
    expect((await update(secondCookie, userId, { role: "admin" })).status).toBe(200);
    // Admin khác thì khóa được.
    const again = await signIn(SEED_ACCOUNTS.admin);
    expect((await call("/admin/ban-user", { userId: second.id }, { cookie: again })).status).toBe(200);
    test.db.update(schema.staff).set({ active: true }).where(eq(schema.staff.code, "GV19")).run();
  });
});

describe("giới hạn số lần đăng nhập từ một địa chỉ", () => {
  const max = SIGN_IN_ATTEMPTS_PER_MINUTE;
  const attempt = async (ip: string) => {
    const body = { email: "khong-co@example.com", password: "sai-mat-khau" };
    return (await call("/sign-in/email", body, { ip })).status;
  };

  it("quá số lần thì bị chặn, địa chỉ khác không bị ảnh hưởng", { timeout: 30_000 }, async () => {
    const statuses: number[] = [];
    for (let i = 0; i <= max; i++) statuses.push(await attempt("10.1.1.1"));
    expect(statuses.slice(0, max)).toEqual(Array(max).fill(401));
    expect(statuses[max]).toBe(429);
    expect(await attempt("10.1.1.2")).toBe(401);
  });

  it("tự chèn địa chỉ giả vào X-Forwarded-For không tránh được", { timeout: 30_000 }, async () => {
    for (let i = 0; i < max; i++) {
      expect(await attempt(`192.0.2.${i}, 10.1.1.3, 127.0.0.1`)).toBe(401);
    }
    expect(await attempt("198.51.100.7, 10.1.1.3, 127.0.0.1")).toBe(429);
    expect(await attempt("10.1.1.3")).toBe(429);
    // Người khác đi qua cùng proxy vẫn đăng nhập bình thường.
    expect(await attempt("198.51.100.7, 10.1.1.4, 127.0.0.1")).toBe(401);
  });
});

describe("BETTER_AUTH_SECRET", () => {
  afterEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("BETTER_AUTH_SECRET", "khoa-chi-dung-trong-unit-test-0123456789-abcdef");
  });

  it.each(["", "   "])("báo lỗi rõ khi chạy production mà khóa là %j", (value) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BETTER_AUTH_SECRET", value);
    expect(() => createAuth(test.db)).toThrow("Thiếu BETTER_AUTH_SECRET");
  });
});
