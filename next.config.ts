import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cho phép đổi thư mục build để nhiều `next dev` (E2E song song) không dùng chung.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  typescript: {
    tsconfigPath: process.env.NEXT_TSCONFIG_PATH ?? "tsconfig.json",
  },
  // Không để `next dev` tự tạo/sửa AGENTS.md, CLAUDE.md trong dự án.
  agentRules: false,
  // `next dev` in cả tham số Server Action ra màn hình, trong đó có mật khẩu tạm.
  logging: { serverFunctions: false },
  experimental: {
    agentUpgrade: false,
  },
  turbopack: {
    // Máy có package-lock.json ở thư mục cha nên chỉ rõ gốc dự án.
    root: __dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
