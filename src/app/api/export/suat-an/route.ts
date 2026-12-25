import { loadMealReport } from "@/features/export/queries";
import { exportResponse } from "@/features/export/response";
import { requireAdmin } from "@/server/authz";

export function GET(request: Request) {
  return exportResponse(async () => {
    await requireAdmin();
    return loadMealReport(new URL(request.url).searchParams);
  });
}
