import { useEffect, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

// Shared modal layer. Rendered through a portal on <body> so no page transform /
// stacking context can trap it below the phone bottom nav (z-30). It is the only
// fixed-position layer besides the nav (docs/UI_RULES.md rule 1).
/** Panel height cap: viewport minus the backdrop padding and the iOS home-indicator inset. */
export const MODAL_PANEL_SCROLL_CLASS =
  "max-h-[calc(100dvh-2rem-env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain outline-none";

/** Locks page scroll while open, scrolls the panel to its top and focuses it (not a control). */
export function useModalPanel(panelRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const panel = panelRef.current;
    if (panel) {
      panel.focus({ preventScroll: true });
      panel.scrollTop = 0;
    }
    return () => {
      document.body.style.overflow = prev;
    };
  }, [panelRef]);
}

export function ModalBackdrop({ onClick, children }: { onClick?: () => void; children: ReactNode }) {
  return createPortal(
    <div
      className={`fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:items-center`}
      onClick={onClick}
    >
      {children}
    </div>,
    document.body,
  );
}
