import "server-only";
import { existsSync } from "node:fs";

/**
 * Nạp file `.env*` cho script chạy ngoài Next, theo đúng thứ tự ưu tiên của Next để script và web
 * luôn dùng chung một cơ sở dữ liệu. Biến đã có sẵn trong môi trường không bị ghi đè.
 */
export function loadScriptEnv(): void {
  const mode = process.env.NODE_ENV === "production" ? "production" : "development";
  for (const file of [`.env.${mode}.local`, ".env.local", `.env.${mode}`, ".env"]) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}
