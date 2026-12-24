import path from "node:path";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      // `server-only` ném lỗi ngoài môi trường React Server, nên thay bằng file rỗng.
      "server-only": path.resolve(import.meta.dirname, "test/empty.ts"),
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  test: {
    environment: "node",
    exclude: [...configDefaults.exclude, "e2e/**", ".next*/**", ".codegraph/**", "data/**"],
  },
});
