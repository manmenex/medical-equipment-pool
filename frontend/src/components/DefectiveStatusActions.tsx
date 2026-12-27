import { useState } from "react";

import { DefectReasonField } from "@/components/DefectReasonField";
import { ModalBackdrop } from "@/components/ModalBackdrop";
import { DEFECT_REASON_MAX, defectReasonError } from "@/lib/defectReason";
import { apiErrorMessage } from "@/services/api";
import { changeEquipmentStatus } from "@/services/equipment";

// D41: the two manual status actions of the defective process. Both use the
// existing audited POST /equipment/{id}/status. This is a status correction,
// not a repair/PM workflow: there is no work order, technician or cost.

/** "แจ้งเสีย": available_at_pool -> unavailable_defective, reason required. */
export function MarkDefectiveAction({
  equipmentId,
  label,
  onDone,
}: {
  equipmentId: string;
  label: string;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    setOpen(false);
    setError(null);
  };

  async function confirm() {
    const bad = defectReasonError(reason);
    if (bad) {
      setError(bad);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await changeEquipmentStatus(equipmentId, "unavailable_defective", reason.trim());
      setOpen(false);
      setReason("");
      onDone();
    } catch (err) {
      setError(apiErrorMessage(err, "แจ้งเสียไม่สำเร็จ"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-lg border border-status-repair px-4 py-2 text-sm font-medium text-status-repair"
      >
        แจ้งเสีย
      </button>
      {open && (
        <ModalBackdrop onClick={close} role="dialog" aria-modal="true" aria-label="แจ้งเสีย">
          <div onClick={(e) => e.stopPropagation()} className="surface flex w-full max-w-sm flex-col gap-3 rounded-xl border p-4">
            <h2 className="text-base font-semibold">แจ้งเสีย</h2>
            <p className="text-sm text-[var(--text-muted)]">{label}</p>
            <DefectReasonField value={reason} onChange={setReason} />
            {error && (
              <p role="alert" className="text-sm text-status-repair">
                {error}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={close} disabled={busy} className="min-h-11 rounded-lg border border-[var(--border)] px-3 text-sm">
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={() => void confirm()}
                disabled={busy}
                className="min-h-11 rounded-lg bg-status-repair px-3 text-sm font-semibold text-white disabled:opacity-50"
              >
                {busy ? "กำลังบันทึก..." : "ยืนยันแจ้งเสีย"}
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}
    </>
  );
}

/** "ใช้งานได้แล้ว": unavailable_defective -> available_at_pool, optional note. */
export function MarkUsableAction({
  equipmentId,
  label,
  onDone,
  className = "rounded-lg border border-status-available px-4 py-2 text-sm font-medium text-status-available",
}: {
  equipmentId: string;
  label: string;
  onDone: () => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    setOpen(false);
    setError(null);
  };

  async function confirm() {
    if (note.trim().length > DEFECT_REASON_MAX) {
      setError(`หมายเหตุยาวเกิน ${DEFECT_REASON_MAX} ตัวอักษร`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await changeEquipmentStatus(equipmentId, "available_at_pool", note.trim() || undefined);
      setOpen(false);
      setNote("");
      onDone();
    } catch (err) {
      setError(apiErrorMessage(err, "เปลี่ยนสถานะไม่สำเร็จ"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className} aria-label={`ใช้งานได้แล้ว ${label}`}>
        ใช้งานได้แล้ว
      </button>
      {open && (
        <ModalBackdrop onClick={close} role="dialog" aria-modal="true" aria-label="ใช้งานได้แล้ว">
          <div onClick={(e) => e.stopPropagation()} className="surface flex w-full max-w-sm flex-col gap-3 rounded-xl border p-4">
            <h2 className="text-base font-semibold">ปิดงานเสีย: ใช้งานได้แล้ว</h2>
            <p className="text-sm text-[var(--text-muted)]">{label}</p>
            <p className="text-sm">เครื่องจะกลับเป็น “พร้อมใช้งาน” ที่คลัง (บันทึกประวัติและผู้ทำรายการ)</p>
            <DefectReasonField value={note} onChange={setNote} label="หมายเหตุ" required={false} showChips={false} />
            {error && (
              <p role="alert" className="text-sm text-status-repair">
                {error}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={close} disabled={busy} className="min-h-11 rounded-lg border border-[var(--border)] px-3 text-sm">
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={() => void confirm()}
                disabled={busy}
                className="min-h-11 rounded-lg bg-status-available px-3 text-sm font-semibold text-white disabled:opacity-50"
              >
                {busy ? "กำลังบันทึก..." : "ยืนยัน"}
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}
    </>
  );
}
