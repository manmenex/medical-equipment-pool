import { useRef, useState } from "react";

import { ChecksEditor } from "@/components/entry/ChecksEditor";
import { ModalBackdrop, MODAL_PANEL_SCROLL_CLASS, useModalPanel } from "@/components/ModalBackdrop";
import { composeReason } from "@/components/TransactionCorrectionMenu";
import { useQuickPresets } from "@/hooks/useQuickPresets";
import { apiErrorMessage } from "@/services/api";
import { WARD_CORRECTION_REASON_MAX_LENGTH, editTransactionChecks } from "@/services/borrow";
import { defaultChecks } from "@/services/checks";
import type { MonitorEvent } from "@/services/monitor";
import type { Checks } from "@/types";

// "แก้ไขเครื่องมือเสริม": one modal to pick a job (submission) and a device in it
// and correct the accessory checklist ticks / Cuff counts of every device. Each
// changed device is saved through the audited D28 edit-checks correction
// (POST /transactions/{id}/edit-checks), one request per device; a failure is
// shown on its own device and does not touch the others.

export interface EditableJob {
  key: string;
  label: string;
  events: MonitorEvent[];
}

interface Props {
  jobs: EditableJob[];
  initialJobKey: string;
  initialEventId?: string;
  onClose: () => void;
  onSaved: () => void;
}

type Result = { ok: boolean; text: string };

const baseChecks = (e: MonitorEvent): Checks => e.checks ?? defaultChecks(e.checklist_kind ?? "standard");
/** Only the latest event of a transaction is editable: an open dispatch or a receipt (the server enforces it). */
export const isCheckEditable = (e: MonitorEvent) => !e.voided && (e.kind === "receipt" || !!e.is_open);
const same = (a: Checks, b: Checks) => JSON.stringify(a) === JSON.stringify(b);

export function EditJobChecksModal({ jobs, initialJobKey, initialEventId, onClose, onSaved }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  useModalPanel(panelRef);
  const { reasons } = useQuickPresets();
  const [jobKey, setJobKey] = useState(initialJobKey);
  const [eventId, setEventId] = useState<string | null>(initialEventId ?? null);
  const [drafts, setDrafts] = useState<Record<string, Checks>>({});
  const [results, setResults] = useState<Record<string, Result>>({});
  const [preset, setPreset] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);

  const job = jobs.find((j) => j.key === jobKey) ?? jobs[0];
  const devices = (job?.events ?? []).filter(isCheckEditable);
  const current = devices.find((e) => e.id === eventId) ?? devices[0];
  const draftOf = (e: MonitorEvent) => drafts[e.id] ?? baseChecks(e);
  const dirty = devices.filter((e) => e.id in drafts && !same(drafts[e.id], baseChecks(e)));
  const reason = composeReason(preset, other);
  const reasonOk = reason.length > 0 && reason.length <= WARD_CORRECTION_REASON_MAX_LENGTH;
  const label = (e: MonitorEvent) => e.equipment.bcm_code ?? e.equipment.name;

  const save = async () => {
    if (busy || !reasonOk || dirty.length === 0) return;
    setBusy(true);
    const next = { ...results };
    let anyOk = false;
    for (const e of dirty) {
      try {
        await editTransactionChecks(e.id, reason, drafts[e.id], e.kind);
        next[e.id] = { ok: true, text: "บันทึกแล้ว" };
        anyOk = true;
        // The saved value is now the baseline; drop the draft once the list refreshes.
      } catch (err) {
        next[e.id] = { ok: false, text: apiErrorMessage(err, "แก้ไขเครื่องมือเสริมไม่สำเร็จ") };
      }
    }
    setResults(next);
    setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([id]) => next[id]?.ok !== true)));
    setBusy(false);
    if (anyOk) onSaved();
  };

  return (
    <ModalBackdrop onClick={() => !busy && onClose()}>
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="แก้ไขเครื่องมือเสริม"
        onClick={(e) => e.stopPropagation()}
        className={`surface flex w-full max-w-md flex-col gap-3 rounded-xl border p-4 sm:max-w-lg ${MODAL_PANEL_SCROLL_CLASS}`}
      >
        <h2 className="text-base font-semibold">แก้ไขเครื่องมือเสริม</h2>

        <label className="flex flex-col gap-1 text-sm font-medium">
          งาน
          <select
            value={job?.key ?? ""}
            disabled={busy}
            onChange={(e) => {
              setJobKey(e.target.value);
              setEventId(null);
            }}
            className="w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-3 text-base font-normal"
          >
            {jobs.map((j) => (
              <option key={j.key} value={j.key}>
                {j.label}
              </option>
            ))}
          </select>
        </label>

        <div role="group" aria-label="เลือกเครื่อง" className="flex flex-wrap gap-2">
          {devices.map((e) => (
            <button
              key={e.id}
              type="button"
              aria-pressed={current?.id === e.id}
              disabled={busy}
              onClick={() => setEventId(e.id)}
              className={`min-h-11 rounded-full border px-4 text-sm ${current?.id === e.id ? "border-status-borrowed bg-status-borrowed/10" : "border-[var(--border)]"}`}
            >
              {label(e)}
              {dirty.includes(e) && <span aria-label="แก้ไขแล้ว"> •</span>}
            </button>
          ))}
        </div>

        {current && (
          <section aria-label={`รายการตรวจ ${label(current)}`} className="flex flex-col gap-2">
            <p className="text-sm font-medium">
              {label(current)} · {current.kind === "dispatch" ? "เบิก" : "รับคืน"}
            </p>
            <ChecksEditor
              checks={draftOf(current)}
              onChange={(c) => setDrafts((d) => ({ ...d, [current.id]: c }))}
            />
          </section>
        )}

        {devices.map((e) =>
          results[e.id] ? (
            <p key={e.id} role={results[e.id].ok ? "status" : "alert"} className={`text-sm ${results[e.id].ok ? "" : "text-status-repair"}`}>
              {label(e)}: {results[e.id].text}
            </p>
          ) : null,
        )}

        <div>
          <p className="mb-1 text-sm font-medium">เหตุผล *</p>
          <div role="group" aria-label="เหตุผลการแก้ไขเครื่องมือเสริม" className="flex flex-wrap gap-2">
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
          </div>
          <input
            aria-label="อื่นๆ (ระบุ) เครื่องมือเสริม"
            placeholder="อื่นๆ (ระบุ)"
            value={other}
            onChange={(e) => setOther(e.target.value)}
            className="mt-2 w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm"
          />
        </div>

        <div className="flex gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="min-h-11 flex-1 rounded-lg border border-[var(--border)] font-medium disabled:opacity-60">
            ปิด
          </button>
          <button
            type="button"
            disabled={busy || !reasonOk || dirty.length === 0}
            onClick={() => void save()}
            className="min-h-11 flex-1 rounded-lg bg-status-borrowed font-medium text-white disabled:opacity-60"
          >
            {busy ? "กำลังบันทึก..." : `บันทึก (${dirty.length} เครื่อง)`}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
