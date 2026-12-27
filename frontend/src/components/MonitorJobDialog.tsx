import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { DefectReasonField } from "@/components/DefectReasonField";
import { isCheckEditable } from "@/components/EditJobChecksModal";
import { EquipmentAutocomplete } from "@/components/EquipmentAutocomplete";
import { ModalBackdrop, MODAL_PANEL_SCROLL_CLASS, useModalPanel } from "@/components/ModalBackdrop";
import { CorrectionDialog, N_SMART_VOID_WARNING, composeReason } from "@/components/TransactionCorrectionMenu";
import { useQuickPresets } from "@/hooks/useQuickPresets";
import { defectReasonError } from "@/lib/defectReason";
import { apiErrorMessage } from "@/services/api";
import {
  WARD_CORRECTION_REASON_MAX_LENGTH,
  addDeviceToJob,
  getTransaction,
  moveJobWard,
  switchTransactionAction,
  voidTransaction,
} from "@/services/borrow";
import { listWards } from "@/services/masterData";
import type { MonitorEvent, MonitorKind } from "@/services/monitor";
import type { Equipment, ReceiptOutcome, TransactionOut } from "@/types";

// The one edit window of a Monitor card (Owner 2026-12-27; it replaced a whole-job window
// and a per-device menu). First what to do, then which devices: a job with one device skips
// the second question. Void and switch run the existing audited D28 endpoints one device
// after another; a failure is reported on its device and does not touch the others.

type Action = "change" | "move" | "add" | "switch" | "void";
type Progress = { state: "running" | "ok" | "error"; message?: string };

interface Props {
  /** The devices the window was opened for, always the same set; their state may refresh. */
  events: MonitorEvent[];
  /** Devices whose event is no longer in the current list: shown, never a target. */
  goneIds?: string[];
  title: string;
  onClose: () => void;
  /** Opens the accessory-ticks editor for this job. */
  onEditChecks: () => void;
  /**
   * Called after a change; `focus` is the resulting transaction to show once the window
   * closes. Resolves when the list has been read again: true when that worked.
   */
  onFinished: (focus: { id: string; kind: MonitorKind } | null) => Promise<boolean>;
}

const nameOf = (e: MonitorEvent) => e.equipment.bcm_code ?? e.equipment.name;
const BUTTON = "min-h-11 rounded-lg border border-[var(--border)] px-4 font-medium disabled:opacity-60";
const PRIMARY = "min-h-11 rounded-lg bg-status-borrowed px-4 font-medium text-white disabled:opacity-60";
const SELECT = "block w-full min-w-0 max-w-none rounded-lg border border-[var(--border)] bg-transparent px-3 py-3 text-base";
const chip = (on: boolean) => (on ? "border-status-borrowed bg-status-borrowed/10" : "border-[var(--border)]");

export function MonitorJobDialog({ events, goneIds = [], title, onClose, onEditChecks, onFinished }: Props) {
  const kind = events[0]?.kind ?? "dispatch";
  const switchTo = kind === "dispatch" ? "รับคืน" : "เบิกจ่าย";
  // Only a device's latest event can be corrected. A dispatch that was received is corrected
  // on the receipt tab: from here the server would correct the receipt instead.
  const isGone = (e: MonitorEvent) => goneIds.includes(e.id);
  const editable = events.filter((e) => isCheckEditable(e) && !isGone(e));
  const single = events.length === 1;

  const { reasons } = useQuickPresets();
  const [action, setAction] = useState<Action | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [preset, setPreset] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [outcome, setOutcome] = useState<ReceiptOutcome | null>(null);
  // D41: one reason applies to every device received as defective.
  const [defectReason, setDefectReason] = useState("");
  const [wardId, setWardId] = useState("");
  const [addEquipment, setAddEquipment] = useState<Equipment | null>(null);
  const [changing, setChanging] = useState<TransactionOut | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false); // synchronous guard against a fast double tap
  // Succeeded devices are never sent again. A failed one may still have been saved (lost
  // answer), and a receipt and its dispatch share one id: sending the void again would then
  // void the dispatch. So nothing is sent until the list has been read again after a change.
  const [unread, setUnread] = useState<"loading" | "failed" | null>(null);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useModalPanel(panelRef);
  // Each step replaces the button that was pressed: keep keyboard and screen reader in the window.
  useEffect(() => panelRef.current?.focus({ preventScroll: true }), [action, changing, success]);
  const { data: wards } = useQuery({ queryKey: ["wards"], queryFn: listWards });

  const reason = composeReason(preset, other);
  const reasonOk = reason.length > 0 && reason.length <= WARD_CORRECTION_REASON_MAX_LENGTH;
  const remaining = editable.filter((e) => progress[e.id]?.state !== "ok");
  const targets = single ? remaining : remaining.filter((e) => picked.includes(e.id));
  const allPicked = remaining.length > 0 && targets.length === remaining.length;
  const count = `${targets.length} เครื่อง`;

  const go = (next: Action | null) => {
    setAction(next);
    setError(null);
    setPicked([]);
    setWardId("");
    setProgress((p) => Object.fromEntries(Object.entries(p).filter(([, v]) => v.state === "ok")));
    panelRef.current?.scrollTo?.({ top: 0 });
  };

  /** One request at a time; the outcome is shown here. */
  const guarded = async (work: () => Promise<void>, fallback: string) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(apiErrorMessage(err, fallback));
    } finally {
      setBusy(false);
      running.current = false;
    }
  };

  const finish = async (focus: { id: string; kind: MonitorKind } | null) => {
    setBusy(false); // the window may be closed while the list loads
    setUnread("loading");
    setUnread((await onFinished(focus)) ? null : "failed");
  };

  const openChange = (e: MonitorEvent) =>
    guarded(async () => setChanging(await getTransaction(e.id)), "โหลดรายการไม่สำเร็จ");

  const addDevice = () =>
    guarded(async () => {
      await addDeviceToJob(editable[0].id, addEquipment!.id);
      setSuccess(`เพิ่ม ${addEquipment!.bcm_code ?? addEquipment!.equipment_name} เข้าชุดแล้ว`);
      await finish(null);
    }, "เพิ่มเครื่องเข้าชุดไม่สำเร็จ");

  const moveWard = () =>
    guarded(async () => {
      await moveJobWard(targets.map((e) => e.id), wardId, reason);
      setSuccess(`ย้าย ${count}ไปหอผู้ป่วยใหม่แล้ว`);
      await finish(null);
    }, "ย้ายหอผู้ป่วยไม่สำเร็จ (ไม่มีรายการใดถูกเปลี่ยน)");

  const run = (what: "void" | "switch") =>
    guarded(async () => {
      const next = { ...progress };
      let focus: { id: string; kind: MonitorKind } | null = null;
      let failed = 0;
      for (const e of targets) {
        next[e.id] = { state: "running" };
        setProgress({ ...next });
        try {
          if (what === "void") await voidTransaction(e.id, reason, kind);
          else {
            const res = await switchTransactionAction(
              e.id,
              kind === "dispatch"
                ? { reason, event: kind, outcome: outcome!, ...(outcome === "defective" ? { defect_reason: defectReason.trim() } : {}) }
                : { reason, event: kind, ward_id: wardId },
            );
            const id = res?.new_transaction?.id;
            if (!focus && id) focus = { id, kind: kind === "dispatch" ? "receipt" : "dispatch" };
          }
          next[e.id] = { state: "ok" };
        } catch (err) {
          failed += 1;
          next[e.id] = { state: "error", message: apiErrorMessage(err, "แก้ไขรายการไม่สำเร็จ") };
        }
        setProgress({ ...next });
      }
      const verb = what === "void" ? "ยกเลิก" : `สลับเป็น${switchTo}`;
      if (failed === 0) setSuccess(`${verb}แล้ว ${count}`);
      else setError(`${verb}สำเร็จ ${targets.length - failed} จาก ${count} · ไม่สำเร็จ ${failed} เครื่อง (เครื่องอื่นไม่ได้รับผลกระทบ)`);
      await finish(focus);
    }, "แก้ไขรายการไม่สำเร็จ");

  if (changing) {
    return (
      <CorrectionDialog
        mode="change"
        transaction={changing}
        onEditInstead={() => undefined}
        onClose={() => setChanging(null)}
        onDone={(_, result) => {
          const id = result?.new_transaction?.id;
          setChanging(null);
          setSuccess("เปลี่ยนเครื่องแล้ว");
          void finish(id ? { id, kind } : null);
        }}
      />
    );
  }

  const menu: { action: Action | "checks"; label: string; danger?: boolean }[] = [
    { action: "checks", label: "แก้ไขเครื่องมือเสริม" },
    { action: "change", label: "เปลี่ยนเครื่อง" },
    ...(kind === "dispatch"
      ? ([
          { action: "move", label: "ย้ายไปหอผู้ป่วยอื่น" },
          { action: "add", label: "เพิ่มเครื่องเข้าชุด" },
        ] as const)
      : []),
    { action: "switch", label: `สลับเป็น${switchTo}` },
    { action: "void", label: "ยกเลิกรายการ", danger: true },
  ];
  const heading = action ? menu.find((m) => m.action === action)!.label : "แก้ไข";

  const wardSelect = (label: string) => (
    <select aria-label={label} value={wardId} disabled={busy} onChange={(e) => setWardId(e.target.value)} className={SELECT}>
      <option value="">- เลือกหอผู้ป่วย -</option>
      {(wards ?? []).map((w) => (
        <option key={w.id} value={w.id}>
          {w.name}
        </option>
      ))}
    </select>
  );

  const deviceState = (e: MonitorEvent) => {
    const p = progress[e.id];
    if (p?.state === "running") return <span className="text-xs">กำลังดำเนินการ...</span>;
    if (p?.state === "ok") return <span className="text-xs">สำเร็จ</span>;
    if (p?.state === "error")
      return (
        <span role="alert" className="text-xs text-status-repair">
          ไม่สำเร็จ: {p.message}
        </span>
      );
    return null;
  };

  return (
    <ModalBackdrop onClick={() => !busy && onClose()}>
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="แก้ไขงาน"
        onClick={(e) => e.stopPropagation()}
        className={`surface flex w-full max-w-md sm:max-w-lg flex-col gap-3 rounded-xl border p-4 ${MODAL_PANEL_SCROLL_CLASS}`}
      >
        <h2 className="text-base font-semibold">{heading}</h2>
        <p className="text-sm text-[var(--text-muted)]">
          {title} · {kind === "dispatch" ? "เบิก" : "รับคืน"} ·{" "}
          {single ? nameOf(events[0]) : `${events.filter((e) => !e.voided).length} เครื่อง`}
        </p>

        {success && (
          <p role="status" className="rounded-lg bg-status-available/10 px-3 py-2 text-sm text-status-available">
            {success}
          </p>
        )}

        {!success && !action && (
          <>
            {editable.length > 0 && (
              <ul className="flex flex-col gap-2">
                {menu.map((m) => (
                  <li key={m.action}>
                    <button
                      type="button"
                      disabled={busy || unread !== null}
                      onClick={() => {
                        if (m.action === "checks") onEditChecks();
                        else if (m.action === "change" && single) void openChange(editable[0]);
                        else go(m.action);
                      }}
                      className={`${m.danger ? BUTTON.replace("border-[var(--border)]", "!border-status-repair !text-status-repair") : BUTTON} w-full text-left`}
                    >
                      {m.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {events
              .filter((e) => isGone(e) || (!e.voided && !isCheckEditable(e)))
              .map((e) => (
                <p key={e.id} className="text-xs text-[var(--text-muted)]">
                  {nameOf(e)}: {isGone(e) ? "รายการเปลี่ยนไปแล้ว" : e.close_reason ? "เบิกซ้ำแล้ว แก้ไขได้ที่รายการล่าสุด" : "รับคืนแล้ว แก้ไขได้ที่แท็บ รับ"}
                </p>
              ))}
          </>
        )}

        {!success && action === "change" && (
          <>
            <p className="text-sm font-medium">เลือกเครื่องที่ผิด</p>
            {editable.map((e) => (
              <button key={e.id} type="button" disabled={busy || unread !== null} onClick={() => void openChange(e)} className={`${BUTTON} text-left`}>
                {nameOf(e)}
              </button>
            ))}
          </>
        )}

        {!success && action === "add" && (
          <>
            <EquipmentAutocomplete label="เครื่องที่จะเพิ่ม" value={addEquipment} onChange={setAddEquipment} />
            <button type="button" disabled={!addEquipment || busy || unread !== null} onClick={() => void addDevice()} className={PRIMARY}>
              {busy ? "กำลังบันทึก..." : "เพิ่มเข้าชุด"}
            </button>
          </>
        )}

        {!success && (action === "move" || action === "switch" || action === "void") && (
          <>
            {action === "void" && (
              <div role="note" className="flex flex-col items-start gap-2 rounded-lg border border-status-repair p-3 text-sm">
                <p>{N_SMART_VOID_WARNING}</p>
                <button type="button" disabled={busy} onClick={() => go(null)} className={BUTTON}>
                  แก้ไขแทน
                </button>
              </div>
            )}

            {!single && (
              <fieldset disabled={busy} className="flex min-w-0 flex-col gap-2 text-sm">
                <legend className="mb-1 font-medium">เลือกเครื่อง *</legend>
                <label className={`flex min-h-11 items-center gap-3 rounded-lg border px-3 font-medium ${chip(allPicked)}`}>
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    checked={allPicked}
                    disabled={remaining.length === 0}
                    onChange={() => setPicked(allPicked ? [] : remaining.map((e) => e.id))}
                  />
                  ทั้งงาน ({remaining.length} เครื่อง)
                </label>
                {editable.map((e) => {
                  const ok = progress[e.id]?.state === "ok";
                  return (
                    <label key={e.id} data-testid={`job-item-${e.id}`} className={`flex min-h-11 flex-wrap items-center gap-3 rounded-lg border px-3 ${chip(picked.includes(e.id) && !ok)}`}>
                      <input
                        type="checkbox"
                        className="h-5 w-5"
                        checked={picked.includes(e.id) && !ok}
                        disabled={ok}
                        onChange={() => setPicked((p) => (p.includes(e.id) ? p.filter((x) => x !== e.id) : [...p, e.id]))}
                      />
                      {nameOf(e)}
                      {deviceState(e)}
                    </label>
                  );
                })}
              </fieldset>
            )}
            {single && deviceState(events[0])}

            {action === "move" && (
              <div>
                <p className="mb-1 text-sm font-medium">ย้ายไปหอผู้ป่วย *</p>
                {wardSelect("หอผู้ป่วยใหม่")}
              </div>
            )}

            {action === "switch" && kind === "receipt" && (
              <div>
                <p className="mb-1 text-sm font-medium">เบิกไปหอผู้ป่วย *</p>
                {wardSelect("หอผู้ป่วยที่เบิก")}
              </div>
            )}

            {action === "switch" && kind === "dispatch" && (
              <div>
                <p className="mb-1 text-sm font-medium">ผลการรับคืน{single ? "" : " (ใช้กับทุกเครื่องที่เลือก)"} *</p>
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
                      disabled={busy}
                      onClick={() => setOutcome(v)}
                      className={`min-h-11 rounded-lg border px-3 text-sm ${chip(outcome === v)}`}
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

            <div>
              <p className="mb-1 text-sm font-medium">เหตุผล *</p>
              <div role="group" aria-label="เหตุผล" className="flex flex-wrap gap-2">
                {reasons.map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={preset === r}
                    disabled={busy}
                    onClick={() => setPreset(preset === r ? null : r)}
                    className={`min-h-11 rounded-full border px-4 text-sm ${chip(preset === r)}`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <input
                aria-label="อื่นๆ (ระบุ)"
                placeholder="อื่นๆ (ระบุ)"
                value={other}
                disabled={busy}
                onChange={(e) => setOther(e.target.value)}
                className="mt-2 w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm"
              />
              {reason.length > WARD_CORRECTION_REASON_MAX_LENGTH && (
                <p className="text-xs text-status-repair">เกิน {WARD_CORRECTION_REASON_MAX_LENGTH} ตัวอักษร</p>
              )}
            </div>

            <button
              type="button"
              disabled={
                !reasonOk ||
                busy ||
                unread !== null ||
                targets.length === 0 ||
                (action === "move" && !wardId) ||
                (action === "switch" &&
                  (kind === "receipt" ? !wardId : !outcome || (outcome === "defective" && !!defectReasonError(defectReason))))
              }
              onClick={() => void (action === "move" ? moveWard() : run(action))}
              className={action === "void" ? PRIMARY.replace("bg-status-borrowed", "bg-status-repair") : PRIMARY}
            >
              {busy ? "กำลังบันทึก..." : `ยืนยัน${action === "move" ? "ย้าย" : action === "void" ? "ยกเลิก" : "สลับ"} (${count})`}
            </button>
          </>
        )}

        {unread === "loading" && !success && <p className="text-sm text-[var(--text-muted)]">กำลังโหลดรายการล่าสุด...</p>}
        {unread === "failed" && !success && (
          <div role="alert" className="flex flex-col items-start gap-2 text-sm text-status-repair">
            <p>ยังโหลดรายการล่าสุดไม่ได้ จึงยังแก้ต่อไม่ได้ (รายการอาจถูกบันทึกไปแล้ว)</p>
            <button type="button" onClick={() => void finish(null)} className={BUTTON}>
              โหลดใหม่
            </button>
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-status-repair">
            {error}
          </p>
        )}

        <div className="flex gap-2">
          {!success && action && (
            <button type="button" disabled={busy} onClick={() => go(null)} className={`${BUTTON} flex-1`}>
              ‹ กลับ
            </button>
          )}
          <button type="button" disabled={busy} onClick={onClose} className={`${BUTTON} flex-1`}>
            ปิด
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
