"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { ExportButton } from "@/components/export-button";
import { PageHeader } from "@/components/page-header";
import { PrintButton } from "@/components/print-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/components/use-hydrated";
import { formatDate, isDateInRange } from "@/domain";
import { cn } from "@/lib/utils";

import { copyFromFirstSemester, type ReplaceResult } from "../actions";
import type { AssignmentBoard } from "../queries";
import { ConfirmActionDialog } from "./asking";
import { ClassTab } from "./class-tab";
import { TeacherTab } from "./teacher-tab";

export const TABS = { lop: "Theo lớp", "giao-vien": "Theo giáo viên" } as const;
export type Tab = keyof typeof TABS;

const hrefOf = (tab: Tab, date: string) => `/phan-cong?${new URLSearchParams({ tab, ngay: date })}`;

/**
 * Ô "Xem tại ngày". Đang gõ bằng bàn phím thì chỉ chuyển khi Enter hoặc rời ô (như ô ngày ở trang điểm
 * danh); chọn từ lịch thì chuyển ngay. Ô không bị dựng lại nên giữ được tiêu điểm.
 */
function ViewDate({
  semester: { startDate, endDate },
  date,
  onChange,
}: {
  semester: AssignmentBoard["semester"];
  date: string;
  onChange: (date: string) => void;
}) {
  const [shown, setShown] = useState(date);
  const [draft, setDraft] = useState(date);
  const typing = useRef(false);
  // Trang đã sang ngày khác (bấm liên kết, quay lại) thì ô theo ngày mới.
  if (shown !== date) {
    setShown(date);
    setDraft(date);
  }

  function go(next: string) {
    // Ngày gõ dở, ngoài học kỳ hoặc không đổi thì trả ô về ngày đang xem.
    if (!isDateInRange(next, startDate, endDate) || next === date) {
      setDraft(date);
      return;
    }
    setDraft(next);
    onChange(next);
  }

  return (
    <label className="flex items-center gap-2 text-sm font-medium">
      Xem tại ngày
      <Input
        type="date"
        className="w-auto"
        value={draft}
        min={startDate}
        max={endDate}
        onPointerDown={() => (typing.current = false)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            go(event.currentTarget.value);
          } else if (!event.altKey && /^(\d|ArrowUp|ArrowDown|Backspace|Delete)$/.test(event.key)) {
            typing.current = true;
          }
        }}
        onChange={(event) => {
          if (typing.current) setDraft(event.target.value);
          else go(event.target.value);
        }}
        onBlur={(event) => go(event.target.value)}
      />
    </label>
  );
}

export function AssignmentPage({ board, tab }: { board: AssignmentBoard; tab: Tab }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [replaced, setReplaced] = useState<ReplaceResult | null>(null);
  const [copying, setCopying] = useState(false);
  const { semester, date } = board;
  const exportName = tab === "lop" ? "phan-cong" : "tong-hop-tiet";

  function onReplaced(result: ReplaceResult) {
    setReplaced(result);
    toast.success("Đã đổi giáo viên.");
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Phân công giảng dạy"
        description={`${semester.name}. Số liệu tại ngày ${formatDate(date)}.`}
        actions={
          <>
            {board.canCopy ? (
              <Button variant="outline" disabled={!hydrated} onClick={() => setCopying(true)}>
                Chép từ học kỳ 1
              </Button>
            ) : null}
            <ExportButton
              href={`/api/export/${exportName}?semesterId=${semester.id}&ngay=${date}`}
            />
            <PrintButton />
          </>
        }
      />

      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Cách xem phân công" className="flex gap-2">
          {(Object.keys(TABS) as Tab[]).map((key) => (
            <Link
              key={key}
              href={hrefOf(key, date)}
              aria-current={key === tab ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8",
                key === tab
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-background hover:bg-muted",
              )}
            >
              {TABS[key]}
            </Link>
          ))}
        </nav>
        <ViewDate
          semester={semester}
          date={date}
          onChange={(next) => router.replace(hrefOf(tab, next), { scroll: false })}
        />
      </div>

      {replaced ? (
        <div
          role="status"
          className="no-print flex flex-wrap items-center gap-2 rounded-lg border border-primary bg-accent px-3 py-2 text-sm"
        >
          <p className="flex-1">
            {replaced.draft
              ? `Đã đổi giáo viên. Bản nháp "${replaced.draft.name}" ${replaced.draft.reused ? "đã được sửa tiếp" : "đã được tạo"}${replaced.draft.unplaced > 0 ? `, còn ${replaced.draft.unplaced} tiết để trống` : ""}. Giáo viên chưa thấy cho tới khi công bố.`
              : "Đã đổi giáo viên. Không có bản nháp thời khóa biểu nào cần công bố."}
          </p>
          {replaced.draft ? (
            <Link
              href={`/thoi-khoa-bieu?ban=${replaced.draft.id}`}
              className="font-medium text-primary underline"
            >
              Mở thời khóa biểu để xem và công bố
            </Link>
          ) : null}
          <Button variant="ghost" size="sm" onClick={() => setReplaced(null)}>
            Ẩn thông báo
          </Button>
        </div>
      ) : null}

      {tab === "lop" ? (
        <ClassTab key={semester.id} board={board} onReplaced={onReplaced} />
      ) : (
        <TeacherTab key={semester.id} board={board} onReplaced={onReplaced} />
      )}

      {copying ? (
        <ConfirmActionDialog
          title="Chép phân công từ học kỳ 1"
          confirmLabel="Chép"
          send={(confirmed) => copyFromFirstSemester({ semesterId: semester.id, confirmed })}
          onDone={({ copied, skipped }) => {
            setCopying(false);
            toast.success([`Đã chép ${copied} phân công.`, ...skipped].join(" "));
          }}
          onClose={() => setCopying(false)}
        />
      ) : null}
    </div>
  );
}
