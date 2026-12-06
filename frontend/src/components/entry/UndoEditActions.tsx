import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { ModalBackdrop, MODAL_PANEL_SCROLL_CLASS } from "@/components/ModalBackdrop";
import { CorrectionDialog } from "@/components/TransactionCorrectionMenu";
import { WardCorrectionDialog } from "@/components/WardCorrectionDialog";
import { canCorrectTransactionWard } from "@/hooks/useAuth";
import { apiErrorMessage } from "@/services/api";
import { getTransaction } from "@/services/borrow";
import { listWards } from "@/services/masterData";
import { useAuthStore } from "@/store/authStore";

// Owner request (2026-12-06): while the undo bar is showing, offer the two most
// common fixes right there -- "แก้ Ward" (D33 ward correction) and "เปลี่ยนเครื่อง"
// (D28 change-device). Both open the EXISTING audited dialogs, which call the
// existing correction services; nothing here writes a transaction itself. The
// server still arbitrates permission and window, and its message is shown as-is.

type Action = "ward" | "device";

interface Props {
  ids: string[];
  labels?: string[];
  /** Receipts never offer "แก้ Ward" (a wrong receipt ward needs no correction, Owner rule). */
  kind?: "dispatch" | "receipt";
  /** Called after a correction succeeded (the undo window no longer applies). */
  onEdited: (message: string) => void;
  /** Reports whether a dialog is open, so the host can pause its countdown. */
  onOpenChange?: (open: boolean) => void;
}

export function UndoEditActions({ ids, labels, kind = "dispatch", onEdited, onOpenChange }: Props) {
  const user = useAuthStore((s) => s.user);
  const [action, setAction] = useState<Action | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);

  useEffect(() => {
    onOpenChange?.(action !== null);
  }, [action, onOpenChange]);

  if (!canCorrectTransactionWard(user) || ids.length === 0) return null;

  const start = (a: Action) => {
    setAction(a);
    setTargetId(ids.length === 1 ? ids[0] : null);
  };
  const close = () => {
    setAction(null);
    setTargetId(null);
  };

  return (
    <div className="flex flex-wrap gap-2">
      {kind === "dispatch" && (
        <button
          type="button"
          onClick={() => start("ward")}
          className="min-h-11 rounded-lg border border-[var(--border)] px-3 text-sm font-medium"
        >
          แก้ Ward
        </button>
      )}
      <button
        type="button"
        onClick={() => start("device")}
        className="min-h-11 rounded-lg border border-[var(--border)] px-3 text-sm font-medium"
      >
        เปลี่ยนเครื่อง
      </button>

      {action && !targetId && (
        <ModalBackdrop onClick={close}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="เลือกเครื่องที่จะแก้ไข"
            onClick={(e) => e.stopPropagation()}
            className={`surface flex w-full max-w-md flex-col gap-3 rounded-xl border p-4 ${MODAL_PANEL_SCROLL_CLASS}`}
          >
            <h2 className="text-base font-semibold">{action === "ward" ? "แก้ Ward" : "เปลี่ยนเครื่อง"} — เลือกเครื่อง</h2>
            <ul className="flex flex-col gap-2">
              {ids.map((id, i) => (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => setTargetId(id)}
                    className="min-h-11 w-full rounded-lg border border-[var(--border)] px-3 text-left text-sm"
                  >
                    {labels?.[i] ?? id}
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" onClick={close} className="min-h-11 self-end rounded-lg border border-[var(--border)] px-4 text-sm font-medium">
              ปิด
            </button>
          </div>
        </ModalBackdrop>
      )}

      {action && targetId && (
        <EditHost
          action={action}
          id={targetId}
          onClose={close}
          onEdited={(m) => {
            close();
            onEdited(m);
          }}
        />
      )}
    </div>
  );
}

function EditHost({ action, id, onClose, onEdited }: { action: Action; id: string; onClose: () => void; onEdited: (m: string) => void }) {
  const tx = useQuery({ queryKey: ["transaction", id], queryFn: () => getTransaction(id), staleTime: 0, gcTime: 0, retry: false });
  const wards = useQuery({ queryKey: ["wards"], queryFn: listWards, enabled: action === "ward" });

  const failed = tx.isError || (action === "ward" && wards.isError);
  if (failed || !tx.data || (action === "ward" && !wards.data)) {
    return (
      <ModalBackdrop onClick={onClose}>
        <div
          role="dialog"
          aria-modal="true"
          aria-label="กำลังเตรียมหน้าต่างแก้ไข"
          onClick={(e) => e.stopPropagation()}
          className="surface flex w-full max-w-sm flex-col gap-3 rounded-xl border p-4"
        >
          {failed ? (
            <p role="alert" className="text-sm text-status-repair">
              {apiErrorMessage(tx.error ?? wards.error, "โหลดรายการไม่สำเร็จ")}
            </p>
          ) : (
            <p role="status" className="text-sm">
              กำลังโหลด...
            </p>
          )}
          <button type="button" onClick={onClose} className="min-h-11 self-end rounded-lg border border-[var(--border)] px-4 text-sm font-medium">
            ปิด
          </button>
        </div>
      </ModalBackdrop>
    );
  }

  if (action === "ward") {
    return <WardCorrectionDialog transaction={tx.data} wards={wards.data!} onClose={onClose} onUpdated={(_t, m) => onEdited(m)} />;
  }
  return <CorrectionDialog mode="change" transaction={tx.data} onEditInstead={() => undefined} onClose={onClose} onDone={(m) => onEdited(m)} />;
}
