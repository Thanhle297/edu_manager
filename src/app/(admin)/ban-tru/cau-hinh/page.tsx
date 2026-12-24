import type { Metadata } from "next";

import { ConfigManager } from "@/features/boarding-duty/components/config-manager";
import { getBoardingConfig } from "@/features/boarding-duty/queries";
import { requireAdminPage } from "@/lib/page-guard";

export const metadata: Metadata = { title: "Cấu hình bán trú" };

export default async function BoardingConfigPage() {
  await requireAdminPage();
  const { shifts, locations } = await getBoardingConfig();
  return <ConfigManager shifts={shifts} locations={locations} />;
}
