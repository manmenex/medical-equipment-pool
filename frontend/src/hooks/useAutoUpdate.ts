import { useEffect } from "react";
import { useLocation } from "react-router-dom";

import { autoApplyIfSafe } from "@/offline/appUpdate";
import { getSyncState } from "@/offline/syncWorker";

export const CHECK_INTERVAL_MS = 5 * 60 * 1000;
export const IDLE_MS = 30 * 1000;

// Owner request 2026-12-02: check for a new version every ~5 min and when the
// app becomes visible, and apply a waiting one at a safe moment (route change,
// becoming visible, or idle). autoApplyIfSafe never reloads mid-entry.
export function useAutoUpdate(): void {
  const { pathname } = useLocation();
  const syncRunning = () => getSyncState().status === "running";

  useEffect(() => {
    void autoApplyIfSafe(syncRunning);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    const check = () => {
      void navigator.serviceWorker?.getRegistration?.().then((r) => r?.update()).catch(() => undefined);
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      check();
      void autoApplyIfSafe(syncRunning);
    };
    document.addEventListener("visibilitychange", onVisible);
    const poll = window.setInterval(check, CHECK_INTERVAL_MS);
    const idle = window.setInterval(() => void autoApplyIfSafe(syncRunning), IDLE_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(poll);
      window.clearInterval(idle);
    };
  }, []);
}
