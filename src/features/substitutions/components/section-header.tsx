import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { cn } from "@/lib/utils";

const TABS = [
  ["nghi-phep", "Nghỉ phép"],
  ["day-thay", "Dạy thay"],
  ["tong-hop", "Tổng hợp"],
] as const;

export type SubstitutionTab = (typeof TABS)[number][0];

export function findTab(value: unknown): SubstitutionTab | undefined {
  return TABS.find(([key]) => key === value)?.[0];
}

/** Tiêu đề trang kèm thanh chuyển mục; mỗi mục có tiêu đề riêng để bản in đọc được. */
export function SectionHeader({
  tab,
  ...header
}: { tab: SubstitutionTab } & React.ComponentProps<typeof PageHeader>) {
  return (
    <>
      <PageHeader {...header} />
      <nav aria-label="Mục dạy thay" className="no-print mb-4 flex flex-wrap gap-1 border-b">
        {TABS.map(([key, label]) => (
          <Link
            key={key}
            href={`/day-thay?tab=${key}`}
            aria-current={key === tab ? "page" : undefined}
            className={cn(
              "border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground",
              key === tab && "border-primary font-medium text-foreground",
            )}
          >
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}
