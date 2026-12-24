import { DownloadIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

type ExportButtonProps = {
  /** Địa chỉ route trả về file, ví dụ `/api/export/phan-cong?semesterId=1`. */
  href: string;
  label?: string;
};

export function ExportButton({ href, label = "Xuất Excel" }: ExportButtonProps) {
  return (
    <Button variant="outline" asChild className="no-print">
      <a href={href} download>
        <DownloadIcon aria-hidden />
        {label}
      </a>
    </Button>
  );
}
