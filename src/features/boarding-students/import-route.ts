import "server-only";

import { ForbiddenError, requireAdmin, UnauthenticatedError } from "@/server/authz";

import { commitImport, previewImport } from "./actions";
import { getTemplate } from "./queries";
import { MAX_IMPORT_BYTES } from "./schemas";

const failure = (message: string, status: number) =>
  Response.json({ ok: false, message }, { status });

async function denied(): Promise<Response | null> {
  try {
    await requireAdmin();
    return null;
  } catch (error) {
    if (error instanceof UnauthenticatedError) return failure(error.message, 401);
    if (error instanceof ForbiddenError) return failure(error.message, 403);
    throw error;
  }
}

/** Route không được Next chống CSRF như Server Action, nên tự đối chiếu `origin`. */
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  return origin !== null && URL.canParse(origin) && new URL(origin).host === host;
}

/** Đọc tối đa `limit` byte, không tin `content-length`. */
async function readBody(request: Request, limit: number): Promise<Blob | null> {
  if (Number(request.headers.get("content-length") ?? 0) > limit) return null;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > limit) return null;
    chunks.push(new Uint8Array(chunk));
  }
  return new Blob(chunks);
}

export async function handleTemplate(): Promise<Response> {
  const refused = await denied();
  if (refused) return refused;
  return new Response(new Uint8Array(await getTemplate()), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": 'attachment; filename="mau-nhap-hoc-sinh.xlsx"',
      "cache-control": "no-store",
    },
  });
}

export async function handleImport(request: Request): Promise<Response> {
  const refused = await denied();
  if (refused) return refused;
  if (!sameOrigin(request)) return failure("Yêu cầu không hợp lệ.", 403);
  // Chừa chỗ cho phần bao của multipart.
  const body = await readBody(request, MAX_IMPORT_BYTES + 64 * 1024);
  if (!body) return failure("File lớn hơn 2 MB.", 413);
  let form: FormData;
  try {
    const type = request.headers.get("content-type") ?? "";
    form = await new Response(body, { headers: { "content-type": type } }).formData();
  } catch {
    return failure("Yêu cầu không hợp lệ.", 400);
  }
  const run = form.get("mode") === "commit" ? commitImport : previewImport;
  return Response.json(await run(form));
}
