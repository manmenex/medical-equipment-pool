import { useLayoutEffect, useRef, useState } from "react";

function scrollParent(el: HTMLElement): Element | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  return document.scrollingElement;
}

/**
 * Which scanned device's panel is open (one at a time). Tapping a row opens it; tapping it
 * again folds it. When another panel above folds at the same time, the page is scrolled by
 * the same amount, so the tapped row stays under the finger (iOS has no scroll anchoring).
 * The opened panel is then brought fully into view above the bottom menu.
 */
export function useItemPanel() {
  const [editing, setEditing] = useState<string | null>(null);
  const tapped = useRef<{ row: HTMLElement; top: number } | null>(null);

  const toggle = (id: string, row: HTMLElement) => {
    tapped.current = { row, top: row.getBoundingClientRect().top };
    setEditing((cur) => (cur === id ? null : id));
  };

  useLayoutEffect(() => {
    const t = tapped.current;
    tapped.current = null;
    if (!t) return;
    const moved = t.row.getBoundingClientRect().top - t.top;
    const sp = scrollParent(t.row);
    if (moved && sp) sp.scrollTop += moved;
    if (editing) t.row.closest("li")?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [editing]);

  return { editing, setEditing, toggle };
}
