"use client";

import type { RemainingPeriods } from "@/domain";
import { cn } from "@/lib/utils";

export interface TrayItem extends RemainingPeriods {
  /** Tên môn. */
  title: string;
  /** GV khi xem theo lớp, lớp khi xem theo GV. */
  subtitle: string;
  color: string;
}

/** Khay "Tiết còn lại": bấm để chọn một phân công rồi bấm vào ô. */
export function RemainingTray({
  items,
  selectedId,
  editable,
  emptyMessage,
  onSelect,
}: {
  items: readonly TrayItem[];
  selectedId: number | null;
  editable: boolean;
  emptyMessage: string;
  onSelect: (assignmentId: number) => void;
}) {
  const remaining = items.filter((item) => item.remainingPeriods > 0);
  const excess = items.filter((item) => item.excessPeriods > 0);
  const total = remaining.reduce((sum, item) => sum + item.remainingPeriods, 0);

  return (
    <section
      aria-label="Tiết còn lại"
      // Cao bằng lưới và tự cuộn, để chọn tiết ở cuối khay vẫn thấy lưới.
      className="no-print w-full shrink-0 lg:max-h-[calc(100dvh-5rem)] lg:w-52 lg:overflow-y-auto lg:p-1"
    >
      <h3 className="mb-2 font-medium">Tiết còn lại{total > 0 ? ` (${total})` : ""}</h3>
      {remaining.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyMessage}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-1">
          {remaining.map((item) => {
            const content = (
              <>
                <span className="font-medium">{item.title}</span>
                <span className="text-xs">{item.subtitle}</span>
                <span className="text-xs">
                  còn {item.remainingPeriods}/{item.requiredPeriods} tiết
                </span>
              </>
            );
            const box = "flex w-full flex-col rounded-md border border-l-4 px-2 py-1.5 text-left text-sm";
            const selected = item.assignmentId === selectedId;
            return (
              <li key={item.assignmentId}>
                {editable ? (
                  <button
                    type="button"
                    data-assignment={item.assignmentId}
                    aria-pressed={selected}
                    onClick={() => onSelect(item.assignmentId)}
                    className={cn(
                      box,
                      "min-h-11 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      selected ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                    )}
                    style={{ borderLeftColor: item.color }}
                  >
                    {content}
                  </button>
                ) : (
                  <div className={box} style={{ borderLeftColor: item.color }}>
                    {content}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {excess.length > 0 ? (
        <ul className="mt-3 space-y-1 text-sm text-destructive">
          {excess.map((item) => (
            <li key={item.assignmentId}>
              {item.title} ({item.subtitle}) xếp dư {item.excessPeriods} tiết, cần gỡ bớt.
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
