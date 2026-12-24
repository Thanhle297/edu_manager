import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { databasePath } from "./client";
import { assertDevelopmentDatabase } from "./dev-database";
import { deleteDatabaseFiles } from "./reset";

let root: string;
beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_URL", "");
  root = mkdtempSync(path.join(tmpdir(), "edu-reset-"));
  mkdirSync(path.join(root, "data"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("assertDevelopmentDatabase", () => {
  it.each(["data/dev.db", "./data/dev.db", "data/../data/dev.db", "data/e2e-3105.db"])(
    "chấp nhận %s",
    (file) => {
      expect(assertDevelopmentDatabase(file, root)).toBe(path.join(root, path.normalize(file)));
    },
  );

  it("chấp nhận khi chưa có thư mục data", () => {
    rmSync(path.join(root, "data"), { recursive: true });
    expect(assertDevelopmentDatabase("data/dev.db", root)).toBe(path.join(root, "data/dev.db"));
  });

  it("chấp nhận khi bản thân dự án được mở qua liên kết", () => {
    const link = path.join(root, "lien-ket");
    mkdirSync(path.join(root, "du-an/data"), { recursive: true });
    symlinkSync(path.join(root, "du-an"), link);
    expect(assertDevelopmentDatabase("data/dev.db", link)).toBe(path.join(link, "data/dev.db"));
  });

  it.each([
    "data/prod.db",
    "data/e2e-.db",
    "data/e2e-1a.db",
    "data/e2e-1.db.bak",
    "data/sub/dev.db",
    "data/backups/../../data2/dev.db",
    "../data/dev.db",
    "dev.db",
    "/var/lib/edu/data/dev.db",
    "data/dev.db/..",
    ":memory:",
    "",
  ])("từ chối %j", (file) => {
    expect(() => assertDevelopmentDatabase(file, root)).toThrow("Từ chối");
  });

  it("từ chối khi NODE_ENV=production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => assertDevelopmentDatabase("data/dev.db", root)).toThrow("production");
  });

  it.each(["http://localhost:3000", "http://127.0.0.1:3100", "  "])(
    "chấp nhận BETTER_AUTH_URL %j",
    (url) => {
      vi.stubEnv("BETTER_AUTH_URL", url);
      expect(() => assertDevelopmentDatabase("data/dev.db", root)).not.toThrow();
    },
  );

  it.each([
    "https://truong.example.com",
    "https://localhost.example.com",
    "https://localhost@truong.example.com",
    "http://10.0.0.5:3000",
    "localhost:3000",
    "khong-phai-url",
  ])("từ chối BETTER_AUTH_URL %j", (url) => {
    vi.stubEnv("BETTER_AUTH_URL", url);
    expect(() => assertDevelopmentDatabase("data/dev.db", root)).toThrow("BETTER_AUTH_URL");
  });
});

describe("deleteDatabaseFiles", () => {
  it("xóa file chính và file phụ, không đụng file khác", () => {
    for (const name of ["dev.db", "dev.db-wal", "dev.db-shm", "prod.db"]) {
      writeFileSync(path.join(root, "data", name), "x");
    }
    deleteDatabaseFiles("data/dev.db", root);
    expect(readdirSync(path.join(root, "data"))).toEqual(["prod.db"]);
    expect(() => deleteDatabaseFiles("data/prod.db", root)).toThrow("Từ chối");
    expect(readdirSync(path.join(root, "data"))).toEqual(["prod.db"]);
  });

  it("không xóa file ngoài dự án khi data hoặc file là liên kết", () => {
    const outside = path.join(root, "ngoai");
    const project = path.join(root, "du-an");
    mkdirSync(outside);
    mkdirSync(project);
    const real = path.join(outside, "dev.db");
    writeFileSync(real, "dữ liệu thật");
    symlinkSync(outside, path.join(project, "data"));
    expect(() => deleteDatabaseFiles("data/dev.db", project)).toThrow("liên kết");
    expect(readFileSync(real, "utf8")).toBe("dữ liệu thật");

    rmSync(path.join(project, "data"));
    mkdirSync(path.join(project, "data"));
    symlinkSync(real, path.join(project, "data/dev.db"));
    expect(() => deleteDatabaseFiles("data/dev.db", project)).toThrow("liên kết");
    expect(readFileSync(real, "utf8")).toBe("dữ liệu thật");
  });
});

describe("databasePath", () => {
  it.each(["", "data/dev.db", "./data/../data/dev.db"])(
    "báo lỗi khi chạy thật mà DATABASE_PATH là %j",
    (file) => {
      vi.stubEnv("DATABASE_PATH", file);
      expect(databasePath()).toBe(path.resolve("data/dev.db"));
      vi.stubEnv("NODE_ENV", "production");
      expect(() => databasePath()).toThrow("phải đặt DATABASE_PATH");
    },
  );

  it("chấp nhận file riêng khi chạy thật", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_PATH", "/var/lib/edu/edu.db");
    expect(databasePath()).toBe("/var/lib/edu/edu.db");
  });
});

// Mỗi test khởi động `tsx` hai lần nên cần thời gian chờ dài hơn mặc định.
describe.each(["reset", "seed"])("scripts/%s.ts", { timeout: 30_000 }, (script) => {
  // Số cổng không có thật: dù chốt chặn hỏng cũng không mất dữ liệu nào.
  const unused = "data/e2e-999999.db";
  const run = (env: Record<string, string>) =>
    spawnSync("node_modules/.bin/tsx", ["--conditions=react-server", `scripts/${script}.ts`], {
      encoding: "utf8",
      env: { ...process.env, NODE_ENV: "development", BETTER_AUTH_URL: "", ...env },
    });

  it("thoát mã khác 0, giữ nguyên file có sẵn và không tạo file mới ở đường dẫn lạ", () => {
    const existing = path.join(root, "data/dev.db");
    writeFileSync(existing, "dữ liệu thật");
    const result = run({ DATABASE_PATH: existing });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Từ chối");
    expect(readFileSync(existing, "utf8")).toBe("dữ liệu thật");

    expect(run({ DATABASE_PATH: path.join(root, "moi/la.db") }).status).not.toBe(0);
    expect(existsSync(path.join(root, "moi"))).toBe(false);
  });

  it("từ chối trên máy chủ thật: có NODE_ENV=production, hoặc quên biến này", () => {
    for (const [name, value] of [
      ["NODE_ENV", "production"],
      ["BETTER_AUTH_URL", "https://truong.example.com"],
    ]) {
      const result = run({ DATABASE_PATH: unused, [name]: value });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("Từ chối");
      expect(existsSync(unused)).toBe(false);
    }
  });
});
