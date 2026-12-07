import { useEffect, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

// Shared modal layer. Rendered through a portal on <body> so no page transform /
// stacking context can trap it below the phone bottom nav (z-30). It is the only
// fixed-position layer besides the nav (docs/UI_RULES.md rule 1); every modal
// must render its backdrop through it (enforced by noCoveringOverlays.test.ts).
/** Panel height cap: viewport minus the backdrop padding and the iOS home-indicator inset. */
export const MODAL_PANEL_SCROLL_CLASS =
  "max-h-[calc(100dvh-2rem-env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain outline-none";

// Shared across nested modals: first open saves the original overflow, last close restores it.
let lockCount = 0;
let savedOverflow = "";

function lockScroll(): () => void {
  if (lockCount++ === 0) {
    savedOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  return () => {
    if (--lockCount === 0) document.body.style.overflow = savedOverflow;
  };
}

/** Locks page scroll (ref-counted), scrolls the panel to its top, focuses it (not a control) and restores focus on close. */
export function useModalPanel(panelRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const unlock = lockScroll();
    const panel = panelRef.current;
    if (panel) {
      panel.focus({ preventScroll: true });
      panel.scrollTop = 0;
    }
    return () => {
      unlock();
      if (opener && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [panelRef]);
}

interface ModalBackdropProps {
  onClick?: () => void;
  children: ReactNode;
  role?: "dialog" | "alertdialog";
  "aria-modal"?: boolean | "true" | "false";
  "aria-label"?: string;
  "aria-labelledby"?: string;
}

/** Full-screen modal layer; locks page scroll (ref-counted) while mounted. */
export function ModalBackdrop({ onClick, children, ...aria }: ModalBackdropProps) {
  useEffect(() => lockScroll(), []);
  return createPortal(
    <div
      className={`fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:items-center`}
      data-modal-backdrop=""
      onClick={onClick}
      {...aria}
    >
      {children}
    </div>,
    document.body,
  );
}
