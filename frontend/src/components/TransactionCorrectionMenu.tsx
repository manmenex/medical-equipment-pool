import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { DefectReasonField } from "@/components/DefectReasonField";
import { defectReasonError } from "@/lib/defectReason";
import { ModalBackdrop, MODAL_PANEL_SCROLL_CLASS, useModalPanel } from "@/components/ModalBackdrop";
import { resolveBcmText } from "@/components/entry/lookup";
import { ScanBar } from "@/components/entry/ScanBar";
import { CorrectionReasonsEditor, PlusEditorButton } from "@/components/QuickPresetEditors";
import { canCorrectTransactionWard, useAuth } from "@/hooks/useAuth";
import { useQuickPresets } from "@/hooks/useQuickPresets";
import { apiErrorMessage } from "@/services/api";
import {
  WARD_CORRECTION_REASON_MAX_LENGTH,
  changeTransactionDevice,
  switchTransactionAction,
  voidTransaction,
} from "@/services/borrow";
import { getEquipment, resolveEquipmentByQr } from "@/services/equipment";
import { listWards } from "@/services/masterData";
import type { CorrectionOut, ReceiptOutcome, TransactionOut } from "@/types";

// Owner Governance 2026-11-27 (D28, layer 3): audited corrections of a
// device's LATEST non-voided transaction. The caller decides "latest"; the
// permission check here is usability only (administrator always, pool staff
// for their own entry in the same shift) -- the backend enforces it and its
// 403 / 409 message is shown as-is. The transaction carries no operator id,
// so the menu is offered to every pool operator and the server arbitrates.

export type CorrectionMode = "void" | "change" | "switch";
type Mode = CorrectionMode;

// Preset reasons (chips) come from the server-side settings (useQuickPresets); the
// submitted reason is the chip label plus any extra text.

export function composeReason(preset: string | null, other: string): string {
  return [preset, other.trim()].filter(Boolean).join(" ");
}

export function isDispatchEvent(tx: TransactionOut): boolean {
  return tx.status === "open";
}

/** A closed row without a receipt was closed by re-dispatch and is never correctable. */
export function isCorrectableShape(tx: TransactionOut): boolean {
  return tx.status === "open" || (tx.status === "closed" && !!tx.returned_at);
}

interface Props {
  transaction: TransactionOut;
  /** Controlled mode: no trigger button; the options open as a modal while `open`. */
  open?: boolean;
  onClose?: () => void;
  /** Adds an "แก้ไขเครื่องมือเสริม" item (caller passes it only when the accessory ticks are editable). */
  onEditChecks?: () => void;
  onCorrected: (message: string, result?: { mode: CorrectionMode; transaction: TransactionOut; outcome?: CorrectionOut }) => void;
}

export function TransactionCorrectionMenu({ transaction, onCorrected, open, onClose, onEditChecks }: Props) {
  const controlled = open !== undefined;
  const { user } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mode, setMode] = useState<Mode | null>(null);

  const canCorrect = canCorrectTransactionWard(user) && isCorrectableShape(transaction);
  if (!canCorrect && !onEditChecks) return null;

  const pick = (m: Mode) => {
    setMenuOpen(false);
    setMode(m);
  };
  const showMenu = controlled ? open && !mode : menuOpen;

  return (
    <div className={controlled ? undefined : "relative inline-block"}>
      {!controlled && (
        <button
          type="button"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((o) => !o)}
          className="min-h-11 rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium"
        >
          แก้ไขรายการ
        </button>
      )}
      {showMenu && ((node) => (controlled ? <ModalBackdrop onClick={() => onClose?.()}>{node}</ModalBackdrop> : node))(
        <ul
          role="menu"
          onClick={(e) => e.stopPropagation()}
          className={`surface flex w-52 flex-col rounded-lg border p-1 shadow-lg ${controlled ? "" : "absolute left-0 z-20 mt-1"}`}
        >
          {onEditChecks && (
            <li role="none">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onClose?.();
                  onEditChecks();
                }}
                className="min-h-11 w-full rounded-md px-3 text-left text-sm"
              >
                แก้ไขเครื่องมือเสริม
              </button>
            </li>
          )}
          {(canCorrect
            ? ([
                ["void", "ยกเลิกรายการ"],
                ["change", "เปลี่ยนเครื่อง"],
                ["switch", "สลับงาน"],
              ] as const)
            : []
          ).map(([m, label]) => (
            <li key={m} role="none">
              <button type="button" role="menuitem" onClick={() => pick(m)} className="min-h-11 w-full rounded-md px-3 text-left text-sm">
                {label}
              </button>
            </li>
          ))}
          {controlled && (
            <li role="none">
              <button type="button" onClick={() => onClose?.()} className="min-h-11 w-full rounded-md px-3 text-left text-sm">
                ปิด
              </button>
            </li>
          )}
        </ul>,
      )}
      {mode && (
        <CorrectionDialog
          mode={mode}
          transaction={transaction}
          onEditInstead={() => setMode("change")}
          onClose={() => {
            setMode(null);
            if (controlled) onClose?.();
          }}
          onDone={(msg, outcome) => {
            const done = mode;
            setMode(null);
            if (controlled) onClose?.();
            onCorrected(msg, outcome && done ? { mode: done, transaction: transaction, outcome } : undefined);
          }}
        />
      )}
    </div>
  );
}

export const N_SMART_VOID_WARNING =
  "รายการนี้อาจถูกคีย์เข้า N Smart ไปแล้ว ถ้ายกเลิก ต้องไปแก้ใน N Smart เองด้วย ถ้าแค่ผิดเครื่องหรือผิด Ward ให้กด แก้ไขแทน";

const TITLES: Record<Mode, string> = { void: "ยกเลิกรายการ", change: "เปลี่ยนเครื่อง", switch: "สลับงาน" };
const DONE: Record<Mode, string> = { void: "ยกเลิกรายการแล้ว", change: "เปลี่ยนเครื่องแล้ว", switch: "สลับงานแล้ว" };

export function CorrectionDialog({
  mode,
  transaction,
  onEditInstead,
  onClose,
  onDone,
}: {
  mode: Mode;
  transaction: TransactionOut;
  onEditInstead: () => void;
  onClose: () => void;
  onDone: (message: string, outcome?: CorrectionOut) => void;
}) {
  const panelRef = useRef<HTMLFormElement>(null);
  useModalPanel(panelRef);
  const dispatch = isDispatchEvent(transaction);
  const { reasons } = useQuickPresets();
  const [preset, setPreset] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<{ id: string; label: string } | null>(null);
  const [outcome, setOutcome] = useState<ReceiptOutcome>("usable");
  // D41: required when switching a dispatch to a defective receipt.
  const [defectReason, setDefectReason] = useState("");
  const [wardId, setWardId] = useState("");
  const needWards = mode === "switch" && !dispatch;
  const { data: wards } = useQuery({ queryKey: ["wards"], queryFn: listWards, enabled: needWards });

  const trimmed = composeReason(preset, other);
  const tooLong = trimmed.length > WARD_CORRECTION_REASON_MAX_LENGTH;
  const ready =
    trimmed.length > 0 &&
    !tooLong &&
    (mode !== "change" || !!target) &&
    (!needWards || !!wardId) &&
    !(mode === "switch" && dispatch && outcome === "defective" && defectReasonError(defectReason)) &&
    !busy;

  const labelOf = (e: { bcm_code?: string | null; asset_number?: string | null; equipment_name: string }) =>
    e.bcm_code ?? e.asset_number ?? e.equipment_name;

  // Return the problem text (or nothing when found) so ScanBar can light its status line.
  const pickByBcm = async (text: string): Promise<string | undefined> => {
    setError(null);
    try {
      const s = await resolveBcmText(text, false);
      if (!s) {
        const m = `ไม่พบเครื่อง ${text}`;
        setError(m);
        return m;
      }
      setTarget({ id: s.id, label: labelOf(await getEquipment(s.id)) });
    } catch (err) {
      const m = apiErrorMessage(err, `ไม่พบเครื่อง ${text}`);
      setError(m);
      return m;
    }
  };
  const pickByQr = async (raw: string): Promise<string | undefined> => {
    setError(null);
    try {
      const eq = await resolveEquipmentByQr(raw);
      setTarget({ id: eq.id, label: labelOf(eq) });
    } catch (err) {
      const m = apiErrorMessage(err, "ไม่พบเครื่องมือจาก QR ที่สแกน");
      setError(m);
      return m;
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      let result: CorrectionOut;
      if (mode === "void") result = await voidTransaction(transaction.id, trimmed);
      else if (mode === "change") result = await changeTransactionDevice(transaction.id, { reason: trimmed, equipment_id: target!.id });
      else
        result = await switchTransactionAction(
          transaction.id,
          dispatch
            ? { reason: trimmed, outcome, ...(outcome === "defective" ? { defect_reason: defectReason.trim() } : {}) }
            : { reason: trimmed, ward_id: wardId },
        );
      onDone(DONE[mode], result);
    } catch (err) {
      setError(apiErrorMessage(err, "แก้ไขรายการไม่สำเร็จ"));
      setBusy(false);
    }
  };

  return (
    <ModalBackdrop onClick={() => !busy && onClose()}>
      <form
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={TITLES[mode]}
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        className={`surface flex w-full max-w-md flex-col gap-3 rounded-xl border p-4 ${MODAL_PANEL_SCROLL_CLASS}`}
      >
        <h2 className="text-base font-semibold">{TITLES[mode]}</h2>
        <p className="text-sm text-[var(--text-muted)]">
          {transaction.transaction_no} · {dispatch ? "เบิก" : "รับคืน"}
        </p>

        {mode === "void" && (
          <div role="note" className="flex flex-col items-start gap-2 rounded-lg border border-status-repair p-3 text-sm">
            <p>{N_SMART_VOID_WARNING}</p>
            <button
              type="button"
              onClick={onEditInstead}
              disabled={busy}
              className="min-h-11 rounded-lg border border-[var(--border)] px-4 font-medium disabled:opacity-60"
            >
              แก้ไขแทน
            </button>
          </div>
        )}

        {mode === "change" && (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">เครื่องที่ถูกต้อง *</p>
            <ScanBar onBcm={pickByBcm} onQr={pickByQr} />
            {target && <p className="text-sm">เปลี่ยนเป็น <strong>{target.label}</strong></p>}
          </div>
        )}

        {mode === "switch" && dispatch && (
          <div>
            <p className="mb-1 text-sm font-medium">เปลี่ยนเป็นรับคืน — ผลการรับคืน</p>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ["usable", "ใช้งานได้"],
                  ["defective", "เสีย"],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={outcome === v}
                  onClick={() => setOutcome(v)}
                  className={`min-h-11 rounded-lg border px-3 text-sm ${outcome === v ? "border-status-borrowed bg-status-borrowed/10" : "border-[var(--border)]"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {outcome === "defective" && (
              <div className="mt-2">
                <DefectReasonField value={defectReason} onChange={setDefectReason} />
              </div>
            )}
          </div>
        )}

        {needWards && (
          <div>
            <label htmlFor="correction-ward" className="mb-1 block text-sm font-medium">
              เปลี่ยนเป็นเบิก — หอผู้ป่วย *
            </label>
            <select
              id="correction-ward"
              value={wardId}
              onChange={(e) => setWardId(e.target.value)}
              className="w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-3 text-base"
            >
              <option value="">- เลือกหอผู้ป่วย -</option>
              {(wards ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <p id="correction-reason-label" className="mb-1 block text-sm font-medium">
            เหตุผล *
          </p>
          <div role="group" aria-labelledby="correction-reason-label" className="flex flex-wrap gap-2">
            {reasons.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={preset === r}
                onClick={() => setPreset(preset === r ? null : r)}
                className={`min-h-11 rounded-full border px-4 text-sm ${preset === r ? "border-status-borrowed bg-status-borrowed/10" : "border-[var(--border)]"}`}
              >
                {r}
              </button>
            ))}
            <PlusEditorButton label="จัดการเหตุผล" title="เหตุผลการแก้ไขรายการ">
              {(close) => <CorrectionReasonsEditor onSaved={close} />}
            </PlusEditorButton>
          </div>
          <input
            id="correction-reason"
            aria-label="อื่นๆ (ระบุ)"
            placeholder="อื่นๆ (ระบุ)"
            value={other}
            onChange={(e) => setOther(e.target.value)}
            className="mt-2 w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm"
          />
          {tooLong && <p className="text-xs text-status-repair">เกิน {WARD_CORRECTION_REASON_MAX_LENGTH} ตัวอักษร</p>}
        </div>

        {error && (
          <p role="alert" className="text-sm text-status-repair">
            {error}
          </p>
        )}

        <div className="flex gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="min-h-11 flex-1 rounded-lg border border-[var(--border)] font-medium disabled:opacity-60">
            ปิด
          </button>
          <button type="submit" disabled={!ready} className="min-h-11 flex-1 rounded-lg bg-status-borrowed font-medium text-white disabled:opacity-60">
            {busy ? "กำลังบันทึก..." : "ยืนยัน"}
          </button>
        </div>
      </form>
    </ModalBackdrop>
  );
}
