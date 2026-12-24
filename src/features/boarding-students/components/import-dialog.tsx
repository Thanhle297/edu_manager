"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionResult } from "@/lib/action";

import type { ImportSummary } from "../actions";
import { IMPORT_PATH, MAX_IMPORT_BYTES, MAX_IMPORT_ROWS } from "../schemas";

export function ImportDialog({ today, onClose }: { today: string; onClose: () => void }) {
  const id = useId();
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [fromDate, setFromDate] = useState(today);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function reset() {
    setSummary(null);
    setFailure(null);
  }

  async function send(mode: "preview" | "commit") {
    if (!file) return;
    reset();
    if (file.size > MAX_IMPORT_BYTES) {
      setFailure("File lớn hơn 2 MB.");
      return;
    }
    setPending(true);
    try {
      const body = new FormData();
      body.set("file", file);
      body.set("fromDate", fromDate);
      body.set("mode", mode);
      const response = await fetch(IMPORT_PATH, { method: "POST", body });
      const result = (await response.json()) as ActionResult<ImportSummary>;
      if (!result.ok) {
        setFailure(result.message);
        return;
      }
      setSummary(result.data);
      if (result.data.committed) {
        toast.success(`Đã nhập: tạo mới ${result.data.created}, cập nhật ${result.data.updated}.`);
        router.refresh();
      }
    } catch {
      setFailure("Không đọc được phản hồi của máy chủ. Vui lòng thử lại.");
    } finally {
      setPending(false);
    }
  }

  const ready = summary && !summary.committed && summary.errors.length === 0;

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Nhập học sinh từ Excel</DialogTitle>
          <DialogDescription>
            File .xlsx, tối đa 2 MB và {MAX_IMPORT_ROWS.toLocaleString("vi-VN")} dòng.{" "}
            <a className="underline" href={IMPORT_PATH} download>
              Tải file mẫu
            </a>
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor={`${id}-file`}>File Excel</Label>
            <Input
              id={`${id}-file`}
              type="file"
              accept=".xlsx"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                reset();
              }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-tu`}>Bán trú bắt đầu từ ngày</Label>
            <Input
              id={`${id}-tu`}
              type="date"
              value={fromDate}
              onChange={(event) => {
                setFromDate(event.target.value);
                reset();
              }}
            />
          </div>
        </div>
        {failure ? (
          <p role="alert" className="text-sm text-destructive">
            {failure}
          </p>
        ) : null}
        {summary && summary.errors.length > 0 ? (
          <div role="alert" className="space-y-1 text-sm text-destructive">
            <p className="font-medium">File có lỗi, chưa ghi dòng nào.</p>
            <ul className="max-h-60 overflow-y-auto">
              {summary.errors.map((error, index) => (
                <li key={index}>
                  {error.row === null ? "" : `Dòng ${error.row}, `}
                  {error.column ? `cột ${error.column}: ` : ""}
                  {error.message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {summary && summary.errors.length === 0 ? (
          <div className="space-y-2 text-sm">
            <p role="status" className="font-medium">
              {summary.committed ? "Đã ghi" : "Sẽ ghi"}: tạo mới {summary.created} học sinh, cập nhật{" "}
              {summary.updated} học sinh, thêm hoặc đổi {summary.enrollments} đăng ký bán trú.
            </p>
            {summary.warnings.length > 0 ? (
              <ul className="max-h-32 overflow-y-auto text-amber-700">
                {summary.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
            {!summary.committed ? (
              <ul className="max-h-48 overflow-y-auto rounded-lg border p-2">
                {summary.rows.map((row) => (
                  <li key={row.row}>
                    Dòng {row.row}: {row.code} - {row.fullName} ({row.className}),{" "}
                    {row.isNew ? "tạo mới" : "cập nhật"}
                    {row.boarding ? ", đăng ký bán trú" : ""}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={pending} onClick={onClose}>
            Đóng
          </Button>
          {ready ? (
            <Button disabled={pending} onClick={() => send("commit")}>
              Ghi dữ liệu
            </Button>
          ) : (
            <Button disabled={pending || !file || !fromDate} onClick={() => send("preview")}>
              {pending ? "Đang xử lý..." : "Xem trước"}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
