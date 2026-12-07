import { useEffect, useRef } from "react";

import { isBackSwipe, isSwipeIgnoredTarget, isStandalonePwa, isSwipeSuspended, type TouchPoint } from "@/lib/backNavigation";

/** Edge-swipe back, installed PWA only (a browser has its own back gesture). Passive listeners only; renders nothing (no overlay, no animation). */
export function useEdgeSwipeBack(enabled: boolean, onBack: () => void) {
  const cb = useRef(onBack);
  cb.current = onBack;
  useEffect(() => {
    if (!enabled || !isStandalonePwa()) return;
    let start: TouchPoint | null = null;
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      start =
        e.touches.length === 1 && t && !isSwipeIgnoredTarget(e.target) && !isSwipeSuspended()
          ? { x: t.clientX, y: t.clientY }
          : null;
    };
    const onEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      const s = start;
      start = null;
      if (s && t && !isSwipeSuspended() && isBackSwipe(s, { x: t.clientX, y: t.clientY })) cb.current();
    };
    const onCancel = () => {
      start = null;
    };
    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchend", onEnd, { passive: true });
    document.addEventListener("touchcancel", onCancel, { passive: true });
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onCancel);
    };
  }, [enabled]);
}
