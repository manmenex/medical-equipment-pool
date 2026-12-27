import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { ModalBackdrop } from "@/components/ModalBackdrop";
import { useOfflineMode } from "@/hooks/useOfflineMode";
import { listOutbox } from "@/offline/offlineStore";
import { logout as apiLogout } from "@/services/auth";
import { isUnreachableError } from "@/services/connectivity";
import { useAuthStore } from "@/store/authStore";

/** This user's own entries not yet accepted by the server (others' rows on a shared device are theirs to send). */
async function myUnsentCount(userId: string | undefined): Promise<number> {
  if (!userId) return 0;
  try {
    return (await listOutbox(userId)).filter((r) => r.state === "pending" || r.state === "sending" || r.state === "held").length;
  } catch {
    return 0; // storage unreadable: nothing reliable to say
  }
}

/**
 * Sign-out needs a warning in two cases (Owner 2026-12-22): without the server nobody can
 * sign back in on this device, and entries still waiting to be sent stay here until the
 * same user signs in again.
 */
export function LogoutButton() {
  const offline = useOfflineMode();
  const navigate = useNavigate();
  const userId = useAuthStore((s) => s.user?.id);
  const logoutStore = useAuthStore((s) => s.logout);
  const [warn, setWarn] = useState<{ offline: boolean; unsent: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const leave = () => {
    logoutStore();
    navigate("/login", { replace: true });
  };

  const signOut = async (unsent: number) => {
    try {
      await apiLogout();
    } catch (err) {
      if (isUnreachableError(err)) {
        setWarn({ offline: true, unsent });
        return;
      }
    }
    leave();
  };

  const onClick = async () => {
    setBusy(true);
    try {
      const unsent = await myUnsentCount(userId);
      if (offline || unsent > 0) setWarn({ offline, unsent });
      else await signOut(0);
    } finally {
      setBusy(false);
    }
  };

  const onConfirm = async () => {
    if (!warn) return;
    if (warn.offline) {
      // The server cannot be told now; leave this device only.
      void apiLogout().catch(() => undefined);
      leave();
      return;
    }
    setBusy(true);
    try {
      await signOut(warn.unsent);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" disabled={busy} onClick={() => void onClick()} className="text-sm text-status-repair hover:underline disabled:opacity-60">
        ออกจากระบบ
      </button>
      {warn && (
        <ModalBackdrop role="dialog" aria-modal="true" aria-label="ยืนยันการออกจากระบบ">
          <div className="surface flex max-w-sm flex-col gap-3 rounded-xl border p-4 text-sm">
            {warn.offline && (
              <p>
                <strong>ตอนนี้ติดต่อเซิร์ฟเวอร์ไม่ได้</strong> ถ้าออกจากระบบ จะเข้าใหม่ไม่ได้จนกว่าการเชื่อมต่อจะกลับมา
              </p>
            )}
            {warn.unsent > 0 && (
              <p>มีรายการรอส่ง {warn.unsent} รายการ รายการไม่หาย แต่จะส่งได้เมื่อคุณเข้าสู่ระบบบนเครื่องนี้อีกครั้ง</p>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" disabled={busy} className="min-h-[44px] rounded-lg border px-3 text-status-repair" onClick={() => void onConfirm()}>
                ออกจากระบบ
              </button>
              <button type="button" disabled={busy} className="min-h-[44px] rounded-lg bg-status-borrowed px-3 font-medium text-white disabled:opacity-60" onClick={() => setWarn(null)}>
                อยู่ในระบบต่อ
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}
    </>
  );
}
