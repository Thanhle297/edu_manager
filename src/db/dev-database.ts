import "server-only";
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";

const DEVELOPMENT_DATABASE = /^data\/(dev|e2e-\d+)\.db$/;
const LOCAL_HOSTS = ["localhost", "127.0.0.1"];

/**
 * Chốt chặn chung cho mọi thao tác chỉ dành cho máy phát triển: làm mới, ghi dữ liệu mẫu, tạo tài
 * khoản thử. Không chỉ dựa vào `NODE_ENV`, vì khi gõ lệnh `npm run` trên máy chủ thì biến này thường
 * không được đặt. Trả về đường dẫn tuyệt đối nếu đạt, ngược lại ném lỗi.
 *
 * Chỉ chấp nhận `data/dev.db` và `data/e2e-<số>.db` nằm thật trong thư mục dự án, và
 * `BETTER_AUTH_URL` để trống hoặc trỏ tới máy này.
 */
export function assertDevelopmentDatabase(rawPath: string, projectRoot = process.cwd()): string {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Từ chối: thao tác này không chạy khi NODE_ENV=production.");
  }
  const url = process.env.BETTER_AUTH_URL?.trim();
  if (url && !(URL.canParse(url) && LOCAL_HOSTS.includes(new URL(url).hostname))) {
    throw new Error(
      `Từ chối: BETTER_AUTH_URL là "${url}", có vẻ đây là máy chủ thật. Thao tác này chỉ chạy khi biến để trống hoặc là localhost.`,
    );
  }

  const absolute = path.resolve(projectRoot, rawPath);
  const relative = path.relative(projectRoot, absolute).split(path.sep).join("/");
  if (!DEVELOPMENT_DATABASE.test(relative)) {
    throw new Error(
      `Từ chối "${rawPath}": chỉ dùng được với data/dev.db hoặc data/e2e-<số>.db trong thư mục dự án.`,
    );
  }
  // Tên đúng chưa đủ: `data` hoặc chính file có thể là liên kết trỏ ra ngoài dự án.
  const directory = path.dirname(absolute);
  if (
    lstatSync(directory, { throwIfNoEntry: false }) &&
    realpathSync(directory) !== path.join(realpathSync(projectRoot), "data")
  ) {
    throw new Error(`Từ chối "${rawPath}": thư mục data là liên kết trỏ ra ngoài dự án.`);
  }
  if (lstatSync(absolute, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Từ chối "${rawPath}": đây là liên kết trỏ tới file khác.`);
  }
  return absolute;
}
