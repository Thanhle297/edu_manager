"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { addDays, formatDate } from "@/domain";

import { applyCopyWeek, previewCopyWeek, type CopyPreview } from "../actions";

/** Xem trước rồi mới ghi việc chép tuần liền trước sang tuần đang xem. */
export function CopyWeekDialog({ week, onClose }: { week: string; onClose: () => void }) {
  const [preview, setPreview] = useState<CopyPreview | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let current = true;
    previewCopyWeek({ week })
      .then((result) => {
        if (!current) return;
        if (result.ok) setPreview(result.data);
        else setFailure(result.message);
      })
      .catch(() => current && setFailure("Không kết nối được tới máy chủ."));
    return () => {
      current = false;
    };
  }, [week]);

  async function apply() {
    setPending(true);
    try {
      const result = await applyCopyWeek({ week });
      if (result.ok) {
        const { created, skipped } = result.data;
        toast.success(`Đã tạo ${created} lượt trực, bỏ qua ${skipped.length} lượt.`);
        onClose();
        return;
      }
      setFailure(result.message);
    } catch {
      setFailure("Không kết nối được tới máy chủ.");
    }
    setPending(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Chép tuần trước</DialogTitle>
          <DialogDescription>
            Chép tuần {formatDate(addDays(week, -7))} sang tuần {formatDate(week)}. Lượt vắng của
            tuần trước cũng được chép, hãy kiểm tra lại những người vắng.
          </DialogDescription>
        </DialogHeader>
        {failure ? (
          <p role="alert" className="text-destructive">
            {failure}
          </p>
        ) : null}
        {preview ? (
          <div className="space-y-2">
            <p className="font-medium">
              Sẽ tạo {preview.created} lượt, bỏ qua {preview.skipped.length} lượt.
            </p>
            {preview.skipped.length > 0 ? (
              <ul aria-label="Lượt bị bỏ qua" className="max-h-[45dvh] space-y-1 overflow-y-auto">
                {preview.skipped.map((item) => (
                  <li key={item.key} className="rounded-md border px-3 py-2">
                    <p>
                      {formatDate(item.date)}: {item.label}
                    </p>
                    <p className="text-xs text-destructive">{item.reasons.join("; ")}</p>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : failure ? null : (
          <p role="status">Đang tính...</p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            Hủy
          </Button>
          <Button disabled={pending || !preview?.created} onClick={apply}>
            {pending ? "Đang chép..." : "Chép lịch"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
