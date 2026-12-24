import { SEED_DUTY_TEACHER, SEED_HOMEROOM_TEACHER } from "./seed-data";

/**
 * Tài khoản thử, CHỈ dùng trên máy phát triển và cho kiểm thử E2E. Mật khẩu nằm công khai trong mã
 * nguồn nên tuyệt đối không tạo các tài khoản này trên máy chủ thật; `createTestAccounts()` chỉ chạy
 * với cơ sở dữ liệu phát triển. Tài khoản thật tạo bằng `npm run create-admin`.
 *
 * File này và `seed-data.ts` không import `server-only` để spec Playwright dùng được.
 */
export const SEED_ACCOUNTS = {
  /** BGH, không gắn hồ sơ nhân sự. */
  admin: {
    email: "admin@example.com",
    password: "Thu-Admin-2026",
    name: "Ban giám hiệu (thử)",
    role: "admin",
    staffCode: null,
  },
  /** GVCN lớp 6A, không có ca trực trong tuần mẫu. */
  homeroomTeacher: {
    email: "gv01@example.com",
    password: "Thu-Gv01-2026",
    name: "Nguyễn Thị Hồng Nhung",
    role: "teacher",
    staffCode: SEED_HOMEROOM_TEACHER.staffCode,
  },
  /** GV trực ngủ, không chủ nhiệm lớp nào. */
  dutyTeacher: {
    email: "gv12@example.com",
    password: "Thu-Gv12-2026",
    name: "Lý Hoàng Nam",
    role: "teacher",
    staffCode: SEED_DUTY_TEACHER.staffCode,
  },
} as const;
