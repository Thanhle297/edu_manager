"use client";

import { useEffect } from "react";

/** Kéo ngày hôm nay vào tầm nhìn nếu lúc mở trang nó còn nằm khuất phía dưới (điện thoại). */
export function ScrollToToday({ targetId }: { targetId: string }) {
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(targetId);
      if (target && target.getBoundingClientRect().top > window.innerHeight / 2) {
        target.scrollIntoView({ block: "start" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [targetId]);
  return null;
}
