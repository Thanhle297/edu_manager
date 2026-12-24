import "server-only";
import { rmSync } from "node:fs";
import { assertDevelopmentDatabase } from "./dev-database";

/** Xóa file cơ sở dữ liệu phát triển cùng các file phụ của SQLite, trả về đường dẫn tuyệt đối. */
export function deleteDatabaseFiles(rawPath: string, projectRoot?: string): string {
  const absolute = assertDevelopmentDatabase(rawPath, projectRoot);
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    rmSync(`${absolute}${suffix}`, { force: true });
  }
  return absolute;
}
