import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/server/auth";

// Better Auth tự kiểm tra quyền từng endpoint (xem `ENDPOINT_ACCESS` ở src/server/auth.ts).
export const { GET, POST } = toNextJsHandler((request: Request) => getAuth().handler(request));
