import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { ModalBackdrop } from "@/components/ModalBackdrop";
import { apiErrorMessage } from "@/services/api";
import { revokeMySessions } from "@/services/auth";
import { useAuthStore } from "@/store/authStore";

/** D46: "ออกจากระบบทุกเครื่อง" for the signed-in user (this device included). */
export function SignOutAllDevices() {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logoutStore = useAuthStore((s) => s.logout);
  const navigate = useNavigate();

  const run = async () => {
    setPending(true);
    try {
      await revokeMySessions();
      logoutStore();
      navigate("/login", { replace: true });
    } catch (err) {
      setConfirming(false);
      setError(apiErrorMessage(err, "ออกจากระบบทุกเครื่องไม่สำเร็จ"));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <button
        onClick={() => {
          setError(null);
          setConfirming(true);
        }}
        className="inline-block self-start rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm"
      >
        ออกจากระบบทุกเครื่อง
      </button>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {confirming && (
        <ModalBackdrop role="dialog" aria-modal="true" aria-label="ยืนยันการออกจากระบบทุกเครื่อง">
          <div className="surface flex max-w-sm flex-col gap-3 rounded-xl border p-4">
            <p>ต้องการออกจากระบบทุกเครื่อง (รวมเครื่องนี้) หรือไม่? ต้องเข้าสู่ระบบใหม่ทุกเครื่อง</p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirming(false)} className="surface rounded-lg border px-3 py-1.5">
                ยกเลิก
              </button>
              <button
                onClick={run}
                disabled={pending}
                className="rounded-lg bg-status-borrowed px-3 py-1.5 text-white"
              >
                ยืนยัน
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}
    </>
  );
}
