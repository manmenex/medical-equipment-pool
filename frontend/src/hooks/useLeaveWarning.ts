import { useEffect } from "react";

/**
 * Scanned devices that were not confirmed yet live only on the page: ask before a menu or
 * page link throws them away (Owner 2026-12-22: "received", but never saved).
 */
export function useLeaveWarning(count: number): void {
  useEffect(() => {
    if (count === 0) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const link = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank" || link.origin !== window.location.origin) return;
      if (link.pathname === window.location.pathname) return; // stays on this page
      if (window.confirm(`ยังไม่ได้กดยืนยัน ${count} เครื่อง ถ้าออกจากหน้านี้รายการจะหาย ต้องการออกหรือไม่?`)) return;
      e.preventDefault();
      e.stopPropagation(); // the router must not see it either
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [count]);
}
