import "server-only";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export const DEFAULT_BACKUP_DIR = "data/backups";
export const DEFAULT_KEEP = 30;

/** Chỉ file khớp đúng mẫu này mới bị dọn; file người dùng tự chép vào thư mục được giữ nguyên. */
const BACKUP_NAME = /^edu-\d{8}-\d{6}\.db$/;

/** `edu-YYYYMMDD-HHmmss.db` theo giờ Việt Nam. */
export function backupFileName(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)!.value;
  return `edu-${get("year")}${get("month")}${get("day")}-${get("hour")}${get("minute")}${get("second")}.db`;
}

export interface BackupResult {
  file: string;
  /** Các bản cũ đã xóa. */
  removed: string[];
}

/**
 * Sao lưu bằng backup API của SQLite nên an toàn khi web đang ghi. Bản cũ chỉ bị dọn sau khi bản
 * mới đã qua `integrity_check`.
 */
export async function backupDatabase(options: {
  source: string;
  directory: string;
  now?: Date;
  keep?: number;
}): Promise<BackupResult> {
  const { source, directory, now = new Date(), keep = DEFAULT_KEEP } = options;
  if (!existsSync(source)) throw new Error(`Không tìm thấy cơ sở dữ liệu ${source}.`);

  // Bản sao có thông tin học sinh, nên chỉ chủ sở hữu được đọc.
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, backupFileName(now));
  // Ghi ra tên tạm, đạt kiểm tra mới đổi tên, để bản hỏng không bao giờ mang tên hợp lệ. Tên tạm là
  // duy nhất nên hai lần sao lưu chạy cùng lúc không ghi vào file của nhau.
  const temporary = `${file}.${randomUUID()}.partial`;

  try {
    const connection = new Database(source, { readonly: true, fileMustExist: true });
    try {
      await connection.backup(temporary);
    } finally {
      connection.close();
    }
    chmodSync(temporary, 0o600);
    verifyBackup(temporary);
    publishBackup(temporary, file);
  } catch (error) {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      rmSync(`${temporary}${suffix}`, { force: true });
    }
    throw error;
  }

  return { file, removed: pruneBackups(directory, keep) };
}

/** Đổi tên tạm thành tên chính thức mà không ghi đè bản lần chạy khác vừa tạo. */
function publishBackup(temporary: string, file: string): void {
  try {
    // `wx` tạo file một cách nguyên tử: chỉ một lần chạy giữ được tên này.
    closeSync(openSync(file, "wx", 0o600));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw new Error(`Bản sao lưu ${file} đã tồn tại.`);
  }
  try {
    renameSync(temporary, file);
  } catch (error) {
    rmSync(file, { force: true });
    throw error;
  }
}

function verifyBackup(file: string): void {
  const connection = new Database(file, { fileMustExist: true });
  try {
    // Bỏ chế độ WAL để bản sao là một file duy nhất, chép đi đâu cũng đủ dữ liệu.
    connection.pragma("journal_mode = DELETE");
    const result = connection.pragma("integrity_check", { simple: true });
    if (result !== "ok") throw new Error(`Bản sao lưu bị hỏng: ${String(result)}`);
  } finally {
    connection.close();
  }
}

/** Giữ `keep` bản mới nhất (tên file xếp theo thời gian), trả về các file đã xóa. */
function pruneBackups(directory: string, keep: number): string[] {
  const outdated = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && BACKUP_NAME.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse()
    .slice(Math.max(keep, 1));
  // `force`: lần sao lưu khác chạy cùng lúc có thể đã xóa trước.
  for (const name of outdated) rmSync(path.join(directory, name), { force: true });
  return outdated;
}
