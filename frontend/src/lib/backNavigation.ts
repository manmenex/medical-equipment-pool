// In-app "back" support for the installed iOS PWA (no browser back button).
// Pure helpers; see components/BackLink.tsx and hooks/useEdgeSwipeBack.ts.

/** Bottom-nav top-level pages: no back affordance. */
const TOP_LEVEL = new Set(["/", "/equipment", "/borrow", "/return", "/monitor", "/standby-summary", "/reports", "/settings"]);

function normalize(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

/** Sensible parent for a sub-page, or null when the page is top-level / not a shell page. */
export function backFallbackPath(pathname: string): string | null {
  const path = normalize(pathname);
  if (TOP_LEVEL.has(path) || path === "/login" || path === "/404") return null;
  if (path.startsWith("/equipment/")) return "/equipment";
  if (path === "/reports/defective/history") return "/reports/defective";
  if (path.startsWith("/reports/")) return "/reports";
  for (const section of ["/imports", "/reconciliation", "/cutover-readiness"]) {
    if (path.startsWith(`${section}/`)) return section;
    if (path === section) return "/settings";
  }
  if (path === "/sync-review" || path === "/admin") return "/settings";
  return "/";
}

export const EDGE_PX = 20;
export const MIN_DX = 70;
export const MAX_DY_RATIO = 0.5; // |dy| must stay under half of dx

export interface TouchPoint {
  x: number;
  y: number;
}

/** True when a touch from `start` to `end` is a left-edge, mostly horizontal, long-enough rightward swipe. */
export function isBackSwipe(start: TouchPoint, end: TouchPoint): boolean {
  const dx = end.x - start.x;
  const dy = Math.abs(end.y - start.y);
  return start.x <= EDGE_PX && dx > MIN_DX && dy < dx * MAX_DY_RATIO;
}

function isHorizontallyScrollable(el: Element): boolean {
  if (el.scrollWidth <= el.clientWidth) return false;
  const ox = getComputedStyle(el).overflowX;
  return ox === "auto" || ox === "scroll";
}

/** Touch targets that keep their own gestures: form fields and horizontal scrollers. */
export function isSwipeIgnoredTarget(target: EventTarget | null): boolean {
  let el = target instanceof Element ? target : null;
  while (el) {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || (el as HTMLElement).isContentEditable) return true;
    if (isHorizontallyScrollable(el)) return true;
    el = el.parentElement;
  }
  return false;
}

/** A modal backdrop or a camera feed anywhere in the document suspends swipe-back. */
export function isSwipeSuspended(doc: Document = document): boolean {
  return !!doc.querySelector("[data-modal-backdrop], video");
}

/** True in an installed PWA (iOS `navigator.standalone` or display-mode: standalone). */
export function isStandalonePwa(): boolean {
  try {
    return (
      (typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches) ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}
