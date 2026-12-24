/**
 * Tải file mẫu (GET) và nhập file (POST). Dùng route thay cho Server Action vì Server Action chỉ
 * nhận tối đa 1 MB, còn file nhập được phép tới 2 MB.
 */
import { handleImport, handleTemplate } from "@/features/boarding-students/import-route";

export async function GET() {
  return handleTemplate();
}

export async function POST(request: Request) {
  return handleImport(request);
}
