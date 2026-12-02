import { useEffect, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

// Shared modal layer. Rendered through a portal on <body> so no page transform /
// stacking context can trap it below the phone bottom nav (z-30). It is the only
// fixed-position layer besides the nav (docs/UI_RULES.md rule 1).
/** Panel height cap: viewport minus the backdrop padding and the iOS home-indicator inset. */
export const MODAL_PANEL_SCROLL_CLASS =
  "max-h-[calc(100dvh-2rem-env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain outline-none";

// Shared across nested modals: first open saves the original overflow, last close restores it.
let lockCount = 0;
let savedOverflow = "";

/** Locks page scroll (ref-counted), scrolls the panel to its top, focuses it (not a control) and restores focus on close. */
export function useModalPanel(panelRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    if (lockCount++ === 0) {
      savedOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    const panel = panelRef.current;
    if (panel) {
      panel.focus({ preventScroll: true });
      panel.scrollTop = 0;
    }
    return () => {
      if (--lockCount === 0) document.body.style.overflow = savedOverflow;
      if (opener && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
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
