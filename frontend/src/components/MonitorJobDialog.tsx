import { useQuery } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";

import { DefectReasonField } from "@/components/DefectReasonField";
import { defectReasonError } from "@/lib/defectReason";
import { ModalBackdrop, MODAL_PANEL_SCROLL_CLASS, useModalPanel } from "@/components/ModalBackdrop";
import { N_SMART_VOID_WARNING, composeReason } from "@/components/TransactionCorrectionMenu";
import { useQuickPresets } from "@/hooks/useQuickPresets";
import { apiErrorMessage } from "@/services/api";
import { EquipmentAutocomplete } from "@/components/EquipmentAutocomplete";
import {
  WARD_CORRECTION_REASON_MAX_LENGTH,
  addDeviceToJob,
  moveJobWard,
  switchTransactionAction,
  voidTransaction,
} from "@/services/borrow";
import { listWards } from "@/services/masterData";
import type { MonitorEvent, MonitorKind } from "@/services/monitor";
import type { Equipment, ReceiptOutcome } from "@/types";

// "แก้ไขงานนี้": whole-slip D28 corrections. Each action runs the existing
// per-transaction void / switch-action endpoints one after another (never a
// bypass of the services). Voided items are skipped; a failure is reported on
// its row and does not touch the others. No ward / receiver editing (not D28).

type Progress = { state: "pending" | "running" | "ok" | "error" | "skipped"; message?: string };

interface Props {
  events: MonitorEvent[];
  title: string;
  /** Per-device correction control (void / change device / switch). */
  renderDevice: (e: MonitorEvent) => ReactNode;
  onClose: () => void;
  /** Opens the accessory-ticks editor for this job; passed only when some event is editable. */
  onEditChecks?: () => void;
  /** Called after a run; `focus` is the first resulting transaction of a switch. */
  onFinished: (focus: { id: string; kind: MonitorKind } | null) => void;
}

export function MonitorJobDialog({ events, title, renderDevice, onClose, onEditChecks, onFinished }: Props) {
  const kind = events[0]?.kind ?? "dispatch";
  const { reasons } = useQuickPresets();
  const [preset, setPreset] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [wholeOpen, setWholeOpen] = useState(false);
  const [outcome, setOutcome] = useState<ReceiptOutcome | null>(null);
  // D41: one reason applies to every device received as defective in this job.
  const [defectReason, setDefectReason] = useState("");
  const [wardId, setWardId] = useState("");
  const [busy, setBusy] = useState(false);
  const [editInstead, setEditInstead] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  useModalPanel(panelRef);
  const running = useRef(false); // synchronous guard against a fast double tap
  const [lockedFor, setLockedFor] = useState<MonitorEvent[] | null>(null);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const { data: wards } = useQuery({ queryKey: ["wards"], queryFn: listWards });
  // "เพิ่มเครื่องเข้าชุด" / "ย้ายทั้งงานไปหอผู้ป่วยอื่น": open dispatch jobs only.
  const openItems = events.filter((e) => e.kind === "dispatch" && !!e.is_open && !e.voided);
  const [addEquipment, setAddEquipment] = useState<Equipment | null>(null);
  const [moveWardId, setMoveWardId] = useState("");
  const [jobBusy, setJobBusy] = useState(false);
  const [jobNote, setJobNote] = useState<{ ok: boolean; text: string } | null>(null);

  const reason = composeReason(preset, other);
  const reasonOk = reason.length > 0 && reason.length <= WARD_CORRECTION_REASON_MAX_LENGTH;
  // Locked after a run until the events refresh (a new array); items that already
  // succeeded are never resent.
  const locked = lockedFor === events;
  const eligible = events.filter((e) => !e.voided && progress[e.id]?.state !== "ok");
  const switchTo = kind === "dispatch" ? "รับคืน" : "เบิกจ่าย";
  const switchReady =
    reasonOk &&
    (kind === "dispatch" ? outcome !== null && !(outcome === "defective" && defectReasonError(defectReason)) : !!wardId);

  const run = async (action: "void" | "switch") => {
    if (running.current || locked) return;
    running.current = true;
    setBusy(true);
    const next: Record<string, Progress> = { ...progress };
    for (const e of events) {
      if (e.voided) next[e.id] = { state: "skipped" };
      else if (next[e.id]?.state !== "ok") next[e.id] = { state: "pending" };
    }
    setProgress({ ...next });
    let focus: { id: string; kind: MonitorKind } | null = null;
    for (const e of eligible) {
      next[e.id] = { state: "running" };
      setProgress({ ...next });
      try {
        if (action === "void") await voidTransaction(e.id, reason);
        else {
          const res = await switchTransactionAction(
            e.id,
            kind === "dispatch"
              ? { reason, outcome: outcome!, ...(outcome === "defective" ? { defect_reason: defectReason.trim() } : {}) }
              : { reason, ward_id: wardId },
          );
          const id = res?.new_transaction?.id;
          if (!focus && id) focus = { id, kind: kind === "dispatch" ? "receipt" : "dispatch" };
        }
        next[e.id] = { state: "ok" };
      } catch (err) {
        next[e.id] = { state: "error", message: apiErrorMessage(err, "แก้ไขรายการไม่สำเร็จ") };
      }
      setProgress({ ...next });
    }
    setBusy(false);
    setLockedFor(events);
    running.current = false;
    onFinished(focus);
  };

  const addDevice = async () => {
    if (running.current || !addEquipment || openItems.length === 0) return;
    running.current = true;
    setJobBusy(true);
    setJobNote(null);
    try {
      await addDeviceToJob(openItems[0].id, addEquipment.id);
      setJobNote({ ok: true, text: `เพิ่ม ${addEquipment.bcm_code ?? addEquipment.equipment_name} เข้าชุดแล้ว` });
      setAddEquipment(null);
      onFinished(null);
    } catch (err) {
      setJobNote({ ok: false, text: apiErrorMessage(err, "เพิ่มเครื่องเข้าชุดไม่สำเร็จ") });
    } finally {
      setJobBusy(false);
      running.current = false;
    }
  };

  const moveWard = async () => {
    if (running.current || !moveWardId || !reasonOk || openItems.length === 0) return;
    running.current = true;
    setJobBusy(true);
    setJobNote(null);
    try {
      await moveJobWard(
        openItems.map((e) => e.id),
        moveWardId,
        reason,
      );
      setJobNote({ ok: true, text: `ย้าย ${openItems.length} เครื่องไปหอผู้ป่วยใหม่แล้ว` });
      setLockedFor(events);
      onFinished(null);
    } catch (err) {
      setJobNote({ ok: false, text: apiErrorMessage(err, "ย้ายหอผู้ป่วยไม่สำเร็จ (ไม่มีรายการใดถูกเปลี่ยน)") });
    } finally {
      setJobBusy(false);
      running.current = false;
    }
  };

  const values = Object.values(progress);
  const failed = values.filter((p) => p.state === "error").length;
  const done = values.filter((p) => p.state === "ok").length;
  const finished = values.length > 0 && !busy;

  return (
    <ModalBackdrop onClick={() => !busy && onClose()}>
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="แก้ไขงานนี้"
        onClick={(e) => e.stopPropagation()}
        className={`surface flex w-full max-w-md sm:max-w-lg flex-col gap-3 rounded-xl border p-4 ${MODAL_PANEL_SCROLL_CLASS}`}
      >
        <h2 className="text-base font-semibold">แก้ไขงานนี้</h2>
        <p className="text-sm text-[var(--text-muted)]">
          {title} · {kind === "dispatch" ? "เบิก" : "รับคืน"} {eligible.length} เครื่อง
        </p>

        {onEditChecks && (
          <button
            type="button"
            disabled={busy}
            onClick={onEditChecks}
            className="min-h-11 rounded-lg border border-[var(--border)] px-4 font-medium disabled:opacity-60"
          >
            แก้ไขเครื่องมือเสริม
          </button>
        )}

        <ul className="flex flex-col gap-2 text-sm" aria-label="รายการในงาน">
          {events.map((e) => {
            const p = progress[e.id];
            return (
              <li key={e.id} data-testid={`job-item-${e.id}`} className="flex flex-wrap items-center gap-2">
                <span className={e.voided ? "line-through opacity-70" : "font-medium"}>{e.equipment.bcm_code ?? e.equipment.name}</span>
                {e.voided && <span className="text-xs text-status-repair">ยกเลิกแล้ว</span>}
                {p?.state === "running" && <span className="text-xs">กำลังดำเนินการ...</span>}
                {p?.state === "ok" && <span className="text-xs">สำเร็จ</span>}
                {p?.state === "error" && (
                  <span role="alert" className="text-xs text-status-repair">
                    ไม่สำเร็จ: {p.message}
                  </span>
                )}
                {!e.voided && !busy && renderDevice(e)}
              </li>
            );
          })}
        </ul>

        {editInstead && (
          <div role="status" className="flex flex-col items-start gap-2 text-sm">
            <p>กด แก้ไขรายการ ที่เครื่องที่ต้องการแก้ (เปลี่ยนเครื่อง / สลับงาน) แทนการยกเลิก</p>
            <button type="button" onClick={() => setEditInstead(false)} className="min-h-11 rounded-lg border border-[var(--border)] px-4 font-medium">
              กลับไปยกเลิกทั้งงาน
            </button>
          </div>
        )}

        {/* Owner 2026-12-15: whole-job void/switch is rare; keep it folded until needed. */}
        {!editInstead && (
          <button
            type="button"
            aria-expanded={wholeOpen}
            onClick={() => setWholeOpen((v) => !v)}
            className="flex min-h-11 items-center justify-between rounded-lg border border-[var(--border)] px-4 text-sm font-medium"
          >
            ยกเลิก / สลับทั้งงาน
            <span aria-hidden="true">{wholeOpen ? "▾" : "▸"}</span>
          </button>
        )}
        {!editInstead && wholeOpen && (
        <>
        <div>
          <p className="mb-1 text-sm font-medium">เหตุผล (ใช้กับทั้งงาน) *</p>
          <div role="group" aria-label="เหตุผลทั้งงาน" className="flex flex-wrap gap-2">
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
            aria-label="อื่นๆ (ระบุ) ทั้งงาน"
            placeholder="อื่นๆ (ระบุ)"
            value={other}
            onChange={(e) => setOther(e.target.value)}
            className="mt-2 w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm"
          />
        </div>

        {kind === "dispatch" ? (
          <div>
          <p className="mb-1 text-sm font-medium">ผลการรับคืน (ใช้กับทุกเครื่องในงานนี้) *</p>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="ผลการรับคืน">
            {(
              [
                ["usable", "ใช้งานได้"],
                ["defective", "ชำรุด"],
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
        ) : (
          <select
            aria-label="หอผู้ป่วย (สลับเป็นเบิกจ่าย)"
            value={wardId}
            onChange={(e) => setWardId(e.target.value)}
            className="block w-full min-w-0 max-w-none rounded-lg border border-[var(--border)] bg-transparent px-3 py-3 text-base"
          >
            <option value="">- เลือกหอผู้ป่วย -</option>
            {(wards ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        )}

        {openItems.length > 0 && (
          <>
            <section aria-label="เพิ่มเครื่องเข้าชุด" className="flex flex-col gap-2">
              <p className="text-sm font-medium">เพิ่มเครื่องเข้าชุด (หอผู้ป่วยเดียวกัน)</p>
              <EquipmentAutocomplete label="เครื่องที่จะเพิ่ม" value={addEquipment} onChange={setAddEquipment} />
              <button
                type="button"
                disabled={!addEquipment || busy || jobBusy}
                onClick={() => void addDevice()}
                className="min-h-11 rounded-lg bg-status-borrowed font-medium text-white disabled:opacity-60"
              >
                เพิ่มเครื่องเข้าชุด
              </button>
            </section>
            <section aria-label="ย้ายทั้งงานไปหอผู้ป่วยอื่น" className="flex flex-col gap-2">
              <p className="text-sm font-medium">ย้ายทั้งงานไปหอผู้ป่วยอื่น (เฉพาะเครื่องที่ยังไม่รับคืน, ใช้เหตุผลด้านบน)</p>
              <select
                aria-label="หอผู้ป่วยใหม่ของทั้งงาน"
                value={moveWardId}
                onChange={(e) => setMoveWardId(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-3 text-base"
              >
                <option value="">- เลือกหอผู้ป่วย -</option>
                {(wards ?? []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!moveWardId || !reasonOk || busy || jobBusy || locked}
                onClick={() => void moveWard()}
                className="min-h-11 rounded-lg bg-status-borrowed font-medium text-white disabled:opacity-60"
              >
                ย้ายทั้งงาน
              </button>
            </section>
            {jobNote && (
              <p role={jobNote.ok ? "status" : "alert"} className={`text-sm ${jobNote.ok ? "" : "text-status-repair"}`}>
                {jobNote.text}
              </p>
            )}
          </>
        )}

        <div role="note" className="flex flex-col items-start gap-2 rounded-lg border border-status-repair p-3 text-sm">
          <p>{N_SMART_VOID_WARNING}</p>
          <button type="button" disabled={busy} onClick={() => setEditInstead(true)} className="min-h-11 rounded-lg border border-[var(--border)] px-4 font-medium disabled:opacity-60">
            แก้ไขแทน
          </button>
        </div>

        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={!reasonOk || busy || locked || eligible.length === 0}
            onClick={() => void run("void")}
            className="min-h-11 rounded-lg bg-status-repair font-medium text-white disabled:opacity-60"
          >
            ยกเลิกทั้งงาน
          </button>
          <button
            type="button"
            disabled={!switchReady || busy || locked || eligible.length === 0}
            onClick={() => void run("switch")}
            className="min-h-11 rounded-lg bg-status-borrowed font-medium text-white disabled:opacity-60"
          >
            สลับทั้งงานเป็น{switchTo}
          </button>
        </div>
        </>
        )}

        {finished && (
          <p role="status" className="text-sm">
            สำเร็จ {done} จาก {events.filter((e) => !e.voided).length} รายการ{failed > 0 ? ` · ไม่สำเร็จ ${failed} รายการ (รายการอื่นไม่ได้รับผลกระทบ)` : ""}
          </p>
        )}

        <button type="button" disabled={busy} onClick={onClose} className="min-h-11 rounded-lg border border-[var(--border)] font-medium disabled:opacity-60">
          ปิด
        </button>
      </div>
    </ModalBackdrop>
  );
}
