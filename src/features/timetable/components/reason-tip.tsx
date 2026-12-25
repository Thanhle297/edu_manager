"use client";

import { useEffect, useState, type RefObject } from "react";

/** Nửa bề rộng tối đa của hộp, để hộp không tràn ra ngoài màn hình. */
const HALF_WIDTH = 150;

/**
 * Một hộp duy nhất hiện lý do (`data-reason`) của ô đang trỏ, đang có tiêu điểm hoặc vừa chạm. Tự
 * lắng nghe trên lưới nên di chuột không làm lưới vẽ lại. Trình đọc màn hình đã có lý do trong nhãn ô.
 */
export function ReasonTip({ grid }: { grid: RefObject<HTMLElement | null> }) {
  const [tip, setTip] = useState<{ text: string; style: React.CSSProperties } | null>(null);

  useEffect(() => {
    const element = grid.current;
    if (!element) return;
    let anchor: HTMLElement | null = null;

    const place = () => {
      const text = anchor?.dataset.reason;
      if (!anchor || !text) {
        setTip(null);
        return;
      }
      const box = anchor.getBoundingClientRect();
      const left = Math.max(
        HALF_WIDTH,
        Math.min(box.left + box.width / 2, window.innerWidth - HALF_WIDTH),
      );
      const below = box.bottom + 90 < window.innerHeight;
      setTip({
        text,
        style: below
          ? { left, top: box.bottom + 6 }
          : { left, bottom: window.innerHeight - box.top + 6 },
      });
    };
    const show = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      const next = target?.closest<HTMLElement>("[data-cell]") ?? null;
      if (event.type === "pointerover" && next === anchor) return;
      anchor = next;
      place();
    };
    const hide = () => {
      anchor = null;
      setTip(null);
    };

    element.addEventListener("pointerover", show);
    element.addEventListener("focusin", show);
    element.addEventListener("click", show);
    element.addEventListener("pointerleave", hide);
    element.addEventListener("focusout", hide);
    // Lưới cuộn theo tiêu điểm khi dùng phím mũi tên nên hộp phải đi theo ô, không tắt.
    window.addEventListener("scroll", place, true);
    return () => {
      element.removeEventListener("pointerover", show);
      element.removeEventListener("focusin", show);
      element.removeEventListener("click", show);
      element.removeEventListener("pointerleave", hide);
      element.removeEventListener("focusout", hide);
      window.removeEventListener("scroll", place, true);
    };
  }, [grid]);

  if (!tip) return null;
  return (
    <div
      role="tooltip"
      style={tip.style}
      className="no-print pointer-events-none fixed z-50 w-max max-w-72 -translate-x-1/2 rounded-md bg-foreground px-3 py-1.5 text-xs text-background shadow-md"
    >
      {tip.text}
    </div>
  );
}
