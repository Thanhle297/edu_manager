// Chuẩn bị cơ sở dữ liệu E2E rồi chạy `next dev`. Được Playwright gọi qua `webServer`.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import Database from "better-sqlite3";

const { PORT, DATABASE_PATH, NEXT_TSCONFIG_PATH } = process.env;

// Chốt chặn: chỉ được xóa file dành riêng cho E2E.
if (!/^\d+$/.test(PORT ?? "") || DATABASE_PATH !== `data/e2e-${PORT}.db`) {
  console.error(`Đường dẫn cơ sở dữ liệu E2E không hợp lệ: ${DATABASE_PATH}`);
  process.exit(1);
}

mkdirSync("data", { recursive: true });
for (const suffix of ["", "-wal", "-shm", "-journal"]) {
  rmSync(`${DATABASE_PATH}${suffix}`, { force: true });
}
const seedCopy = DATABASE_PATH.replace(/\.db$/, ".seed.db");
rmSync(seedCopy, { force: true });

for (const script of ["scripts/migrate.ts", "scripts/seed.ts"]) {
  const result = spawnSync("node_modules/.bin/tsx", ["--conditions=react-server", script], {
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// Bản sao dữ liệu mẫu để mỗi spec bắt đầu lại từ đầu, xem `helpers/data.ts`.
const db = new Database(DATABASE_PATH);
db.prepare("VACUUM INTO ?").run(seedCopy);
db.close();

// Next tự thêm thư mục types của distDir vào tsconfig; dùng file riêng để không sửa tsconfig.json.
if (NEXT_TSCONFIG_PATH) {
  writeFileSync(NEXT_TSCONFIG_PATH, `${JSON.stringify({ extends: "./tsconfig.json" }, null, 2)}\n`);
}

const server = spawn("node_modules/.bin/next", ["dev", "--port", PORT], { stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.kill(signal));
}
server.on("exit", (code) => process.exit(code ?? 0));
