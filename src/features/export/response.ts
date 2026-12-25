/** Phần chung của các route `/api/export`: trả file, đổi lỗi thành mã HTTP và đọc tham số. */
import "server-only";
import { unstable_rethrow } from "next/navigation";

import { today } from "@/lib/today";
import { ForbiddenError, UnauthenticatedError } from "@/server/authz";

import { buildWorkbook, type ReportSpec } from "./workbook";

export class ExportError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
    this.name = "ExportError";
  }
}

const failure = (message: string, status: number) =>
  new Response(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });

export async function exportResponse(load: () => Promise<ReportSpec>): Promise<Response> {
  try {
    const report = await load();
    const school = process.env.SCHOOL_NAME?.trim() || "Trường THCS";
    const body = await buildWorkbook(report, { school, date: today() });
    return new Response(body as Uint8Array<ArrayBuffer>, {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="${report.fileName}.xlsx"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    // Lỗi điều khiển của Next (ví dụ báo route là động) phải đi tiếp.
    unstable_rethrow(error);
    if (
      error instanceof ExportError ||
      error instanceof UnauthenticatedError ||
      error instanceof ForbiddenError
    ) {
      return failure(error.message, error.status);
    }
    console.error(error);
    return failure("Không tạo được file Excel. Vui lòng thử lại.", 500);
  }
}
