import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { CheckGlyphs, ItemEditPanel } from "@/components/entry/ItemEditPanel";
import { ChecksEditor } from "@/components/entry/ChecksEditor";
import { HnField, HnIndicator } from "@/components/entry/HnField";
import { QuickReceiptModal } from "@/components/entry/InlineSwitchModals";
import { fetchEquipmentForBcm, resolveBcmText } from "@/components/entry/lookup";
import { ScanCountHeading } from "@/components/entry/ScanCountHeading";
import { ENTRY_ACCENT, PageTitle } from "@/components/entry/PageTitle";
import { ScanBar, type ScanOutcome } from "@/components/entry/ScanBar";
import { useWardRefs } from "@/components/entry/useWardRefs";
import { WardSection } from "@/components/entry/WardSection";
import { OfflineStaleGate } from "@/components/OfflineStaleGate";
import { UNDO_WINDOW_SECONDS, UndoToast, type UndoTarget } from "@/components/entry/UndoToast";
import { DeviceRow } from "@/components/entry/DeviceRow";
import { useDirtyForm } from "@/hooks/useDirtyForm";
import { useLeaveWarning } from "@/hooks/useLeaveWarning";
import { useItemPanel } from "@/hooks/useItemPanel";
import { useOfflineMode } from "@/hooks/useOfflineMode";
import { cachedChecklistKind, effectiveCachedEquipment, enqueueOfflineDispatch, LocalOpError } from "@/offline/localOps";
import { OfflineStoreError } from "@/offline/offlineStore";
import { hasQueuedReceipt, QUEUED_RECEIPT_MESSAGE, settleUnsent, touchesDevice, UNSENT_DEVICE_MESSAGE } from "@/offline/syncWorker";
import { apiErrorMessage, saveErrorMessage } from "@/services/api";
import { dispatchBatch, type DispatchBatchItem } from "@/services/borrow";
import { batchErrorText, defaultChecks } from "@/services/checks";
import { getDispatchCheck, getEquipment, resolveEquipmentByQr, type DispatchCheck } from "@/services/equipment";
import { STATUS_LABELS } from "@/components/StatusBadge";
import { saveLatestJobLocal } from "@/lib/latestJobLocal";
import { useAuthStore } from "@/store/authStore";
import { useUiStore } from "@/store/uiStore";
import type { Checks, ChecklistKind, Equipment, EquipmentSource } from "@/types";

// Roadmap PR27/PR28 (D3/D4/D7/D10): ward-first multi-equipment dispatch. One
// ward + N scanned items; each item carries its own accessory/Cryo-Cuff check
// and is submitted through dispatch-batch (online) or queued as N single sync
// operations (offline). Roadmap PR31 (D8): status warnings are confirmed by the
// operator pressing the big confirm button (acknowledge + expected_* sent).
export interface DispatchItem {
  /**
   * Made once per scanned item and sent with every attempt, online or queued, so pressing
   * confirm again after a lost answer never records the dispatch twice. Absent where the
   * browser cannot make one (plain http).
   */
  clientId?: string;
  equipmentId: string;
  bcm: string;
  name: string;
  /** null while offline: dispatch-check is unavailable, so no status/kind is known. */
  check: DispatchCheck | null;
  kind: ChecklistKind;
  checks: Checks;
  /** Roadmap PR29: optional patient HN, kept in memory only until submitted/queued. */
  hn: string;
  /** Roadmap PR33 (D14): source badge (DEMO / ยืม). */
  source?: EquipmentSource;
  error?: string;
}

const newClientId = () => globalThis.crypto?.randomUUID?.();

const problem = (code: string, reason: string, message: string): ScanOutcome => ({ code, problem: reason, message });

const isWarning = (c: DispatchCheck | null) => !!c && (c.warning === "already_dispatched" || c.warning === "defective");

function rowSummary(it: DispatchItem) {
  const c = it.check;
  if (c?.warning === "already_dispatched") {
    return <span className="whitespace-nowrap text-xs font-medium text-amber-400">⚠ ค้าง {c.current_ward_name ?? "-"}</span>;
  }
  if (c?.warning === "defective") {
    return <span className="whitespace-nowrap text-xs font-medium text-amber-400">⚠ เสีย</span>;
  }
  return (
    <span className="flex items-center gap-1.5">
      <CheckGlyphs checks={it.checks} />
      <HnIndicator hn={it.hn} />
    </span>
  );
}

export function BorrowPage() {
  const [searchParams] = useSearchParams();
  const presetEquipmentId = searchParams.get("equipment_id");
  const offline = useOfflineMode();
  const { wards } = useWardRefs(offline);
  const bumpWardUsage = useUiStore((s) => s.bumpWardUsage);
  const setLastWard = useUiStore((s) => s.setLastWard);

  const [wardId, setWardId] = useState("");
  const [contact, setContact] = useState("");
  const userId = useAuthStore((s) => s.user?.id);
  const latestQc = useQueryClient();
  // Owner 2026-12-21: remember this job on the device for the offline "งานล่าสุด" bar.
  const rememberJob = () => {
    const w = wards.find((x) => x.id === wardId);
    if (!w) return;
    saveLatestJobLocal(userId, "dispatch", { ward_id: w.id, ward_name: w.name, contact_name: contact.trim() || null });
    void latestQc.invalidateQueries({ queryKey: ["latest-job", "dispatch"] });
  };
  // Owner request (2026-12-06): the ward card shrinks to one line while the camera is open.
  const [wardCollapsed, setWardCollapsed] = useState(false);
  const [note, setNote] = useState("");
  const [items, setItems] = useState<DispatchItem[]>([]);
  const { editing, setEditing, toggle } = useItemPanel();
  const [notice, setNotice] = useState<string | null>(null);
  const [done, setDone] = useState<{ id?: string; bcm: string; ref: string }[]>([]);
  const [queuedCount, setQueuedCount] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  // Devices in the running save. Ones scanned after confirm are not in it and stay editable.
  const [savingIds, setSavingIds] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  // Inline "รับคืนแทน" modal target (equipment id) and its success line.
  const [receiptFor, setReceiptFor] = useState<string | null>(null);
  const [inlineMsg, setInlineMsg] = useState<string | null>(null);
  // D28 layer 2: undo window of the last online save (never set for queued offline ops).
  const [undo, setUndo] = useState<UndoTarget | null>(null);
  const submittingRef = useRef(false);
  const itemsRef = useRef<DispatchItem[]>([]);
  itemsRef.current = items;
  useDirtyForm(items.length > 0);
  useLeaveWarning(items.length);

  const addEquipment = useCallback(
    async (eq: Pick<Equipment, "id" | "bcm_code" | "equipment_name" | "status" | "asset_number" | "equipment_source" | "returned_to_owner_at">) => {
      const label = eq.bcm_code ?? eq.asset_number ?? eq.equipment_name;
      const listed = itemsRef.current.find((i) => i.equipmentId === eq.id);
      if (listed) {
        if (!offline) {
          // Scanned again because something looked wrong: show the device's present state.
          const unsent = await settleUnsent();
          const fresh = await getDispatchCheck(eq.id);
          if (touchesDevice(unsent, eq.id, fresh.open_transaction_id)) {
            const m = `⛔ ${label} ${UNSENT_DEVICE_MESSAGE}`;
            patch(eq.id, { error: UNSENT_DEVICE_MESSAGE });
            setNotice(m);
            return problem(label, "ยังส่งไม่เสร็จ", m);
          }
          const same = fresh.status === listed.check?.status && fresh.open_transaction_id === listed.check?.open_transaction_id;
          if (!same && fresh.dispatchable) {
            patch(eq.id, { check: fresh, error: undefined });
            setNotice(null);
            return { code: label, detail: STATUS_LABELS[fresh.status], detailBad: fresh.status !== "available_at_pool" };
          }
        }
        // D28 layer 1: a device scanned twice in one batch is flagged at once, never added twice.
        if (listed.error === UNSENT_DEVICE_MESSAGE) patch(eq.id, { error: undefined }); // sent meanwhile
        const m = `⚠ ${label} สแกนซ้ำ อยู่ในรายการแล้ว`;
        setNotice(m);
        return problem(label, "สแกนซ้ำ", m);
      }
      let check: DispatchCheck | null = null;
      if (!offline) {
        const unsent = await settleUnsent();
        check = await getDispatchCheck(eq.id);
        if (touchesDevice(unsent, eq.id, check.open_transaction_id)) {
          const m = `⛔ ${label} ${UNSENT_DEVICE_MESSAGE}`;
          setNotice(m);
          return problem(label, "ยังส่งไม่เสร็จ", m);
        }
        if (check.warning === "returned_to_owner") {
          const m = `⛔ ${label} คืนผู้ให้ยืมแล้ว ไม่ถูกเพิ่ม`;
          setNotice(m);
          return problem(label, "คืนผู้ให้ยืมแล้ว", m);
        }
        if (check.warning === "decommissioned" || !check.dispatchable) {
          const m = `⛔ ${label} ปลดระวางแล้ว ไม่ถูกเพิ่ม`;
          setNotice(m);
          return problem(label, "ปลดระวางแล้ว", m);
        }
      } else if (eq.returned_to_owner_at) {
        const m = `⛔ ${label} คืนผู้ให้ยืมแล้ว ไม่ถูกเพิ่ม`;
        setNotice(m);
        return problem(label, "คืนผู้ให้ยืมแล้ว", m);
      } else if (eq.status === "decommissioned") {
        const m = `⛔ ${label} ปลดระวางแล้ว ไม่ถูกเพิ่ม`;
        setNotice(m);
        return problem(label, "ปลดระวางแล้ว", m);
      }
      const kind: ChecklistKind = check?.checklist_kind ?? (offline ? await cachedChecklistKind(eq.id) : "standard");
      setNotice((await hasQueuedReceipt(check?.open_transaction_id)) ? `⚠ ${label} ${QUEUED_RECEIPT_MESSAGE}` : null);
      setInlineMsg(null);
      setDone([]);
      setItems((prev) =>
        prev.some((i) => i.equipmentId === eq.id)
          ? prev
          : [
              ...prev,
              {
                clientId: newClientId(),
                equipmentId: eq.id,
                bcm: label,
                name: eq.equipment_name,
                check,
                kind,
                checks: defaultChecks(kind),
                hn: "",
                source: check?.equipment_source ?? eq.equipment_source,
              },
            ],
      );
      const st = check?.status ?? eq.status;
      return { code: label, detail: STATUS_LABELS[st], detailBad: st !== "available_at_pool" } satisfies ScanOutcome;
    },
    [offline],
  );

  const addById = useCallback(
    async (id: string) => {
      setAdding(true);
      try {
        const eq = offline ? (await effectiveCachedEquipment(id)).equipment : await getEquipment(id);
        return await addEquipment(eq);
      } catch (err) {
        const reason = err instanceof LocalOpError ? err.message : apiErrorMessage(err, "ไม่พบเครื่องมือ");
        const m = `⛔ ${reason} ไม่ถูกเพิ่ม`;
        setNotice(m);
        return problem("", reason, m);
      } finally {
        setAdding(false);
      }
    },
    [offline, addEquipment],
  );

  const addByBcm = useCallback(
    async (text: string) => {
      setAdding(true);
      try {
        const s = await resolveBcmText(text, offline);
        if (!s) {
          const m = `⛔ ไม่พบเครื่อง ${text} ไม่ถูกเพิ่ม`;
          setNotice(m);
          return problem(text, "ไม่พบ", m);
        }
        const eq = offline ? (await effectiveCachedEquipment(s.id)).equipment : await fetchEquipmentForBcm(text, s, getEquipment);
        if (!eq) {
          const m = `⛔ ไม่พบเครื่อง ${text} ไม่ถูกเพิ่ม`;
          setNotice(m);
          return problem(text, "ไม่พบ", m);
        }
        return await addEquipment(eq);
      } catch (err) {
        const reason = err instanceof LocalOpError ? err.message : apiErrorMessage(err, `ไม่พบเครื่อง ${text}`);
        const m = `⛔ ${reason} ไม่ถูกเพิ่ม`;
        setNotice(m);
        return problem(text, "ไม่พบ", m);
      } finally {
        setAdding(false);
      }
    },
    [offline, addEquipment],
  );

  const addByQr = useCallback(
    async (raw: string) => {
      try {
        const eq = await resolveEquipmentByQr(raw);
        return await addEquipment(eq);
      } catch (err) {
        const m = `⛔ ${apiErrorMessage(err, "ไม่พบเครื่องมือจาก QR ที่สแกน")} ไม่ถูกเพิ่ม`;
        setNotice(m);
        return problem("", "ไม่พบ", m);
      }
    },
    [addEquipment],
  );

  useEffect(() => {
    if (presetEquipmentId) void addById(presetEquipmentId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetEquipmentId]);

  const patch = (id: string, p: Partial<DispatchItem>) =>
    setItems((prev) => prev.map((i) => (i.equipmentId === id ? { ...i, ...p } : i)));
  const remove = (id: string) => {
    setItems((prev) => prev.filter((i) => i.equipmentId !== id));
    setEditing(null);
  };

  // D28 layer 1: the device is still out at a ward -- record its receipt in a modal on this page
  // (existing receipt service), then keep the row as available so the dispatch can proceed.
  const receiptDone = (id: string) => {
    const it = itemsRef.current.find((i) => i.equipmentId === id);
    setItems((prev) =>
      prev.map((i) =>
        i.equipmentId === id && i.check
          ? {
              ...i,
              clientId: newClientId(), // dispatched again after that receipt: a new entry
              error: undefined,
              check: {
                ...i.check,
                status: "available_at_pool",
                warning: null,
                requires_acknowledgement: false,
                dispatchable: true,
                current_ward_id: null,
                current_ward_name: null,
                dispatched_at: null,
                open_transaction_id: null,
                open_transaction_no: null,
              },
            }
          : i,
      ),
    );
    setReceiptFor(null);
    setInlineMsg(`✓ รับคืน ${it?.bcm ?? ""} แล้ว พร้อมเบิกจ่าย`);
  };

  // The answer of a save replaces only what was in the list when confirm was pressed; a
  // device scanned while it was running stays.
  const settleItems = (atConfirm: DispatchItem[], left: DispatchItem[]) =>
    setItems((prev) => [...left, ...prev.filter((i) => !atConfirm.some((s) => s.equipmentId === i.equipmentId))]);

  const submit = async () => {
    if (!wardId || items.length === 0 || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSavingIds(items.map((i) => i.equipmentId));
    setNotice(null);
    const atConfirm = items;
    let sent = items;
    try {
      if (offline) {
        // Offline: N single sync operations, sharing the contact name (docs/api/ward-first-entry.md s6).
        const failed: DispatchItem[] = [];
        let queued = 0;
        for (const it of sent) {
          try {
            await enqueueOfflineDispatch({
              op_id: it.clientId,
              equipment_id: it.equipmentId,
              ward_id: wardId,
              notes: note || undefined,
              ward_contact_name: contact.trim() || undefined,
              dispatch_checks: it.checks,
              hn: it.hn.trim() || undefined,
            });
            queued += 1;
          } catch (err) {
            const msg = err instanceof LocalOpError || err instanceof OfflineStoreError ? err.message : "บันทึกในเครื่องไม่สำเร็จ";
            failed.push({ ...it, error: msg });
          }
        }
        settleItems(sent, failed);
        setQueuedCount((n) => n + queued);
        if (queued > 0) {
          setLastWard(wardId);
          bumpWardUsage(wardId);
          rememberJob();
        }
        return;
      }

      // A receipt still in the queue would make the device look out.
      const unsent = await settleUnsent(undefined, true);
      // Not sent: "dispatch again" would close the very transaction that receipt belongs to.
      const waiting = sent
        .filter((it) => isWarning(it.check) && touchesDevice(unsent, it.equipmentId, it.check?.open_transaction_id))
        .map((it) => ({ ...it, error: UNSENT_DEVICE_MESSAGE }));
      sent = sent.filter((it) => !waiting.some((w) => w.equipmentId === it.equipmentId));
      if (sent.length === 0) {
        settleItems(atConfirm, waiting);
        return;
      }
      const payloadItems: DispatchBatchItem[] = sent.map((it) => {
        const base: DispatchBatchItem = { equipment_id: it.equipmentId, checks: it.checks };
        if (it.clientId) base.client_id = it.clientId;
        if (it.hn.trim()) base.hn = it.hn.trim();
        if (isWarning(it.check)) {
          return {
            ...base,
            acknowledge_status_warning: true,
            expected_open_transaction_id: it.check?.open_transaction_id ?? null,
            expected_status: it.check?.status ?? null,
          };
        }
        return base;
      });
      const resp = await dispatchBatch({
        ward_id: wardId,
        ward_contact_name: contact.trim() || null,
        note: note.trim() || null,
        items: payloadItems,
      });
      const ok: { id?: string; bcm: string; ref: string }[] = [];
      const okIds: string[] = [];
      const okLabels: string[] = [];
      const keep: DispatchItem[] = [...waiting];
      const refresh: string[] = [];
      for (let i = 0; i < sent.length; i++) {
        const r = resp.results.find((x) => x.index === i);
        if (r?.ok) {
          ok.push({ id: r.transaction_id ?? undefined, bcm: sent[i].bcm, ref: r.transaction_no ?? "" });
          if (r.transaction_id) {
            okIds.push(r.transaction_id);
            okLabels.push(sent[i].bcm);
          }
        } else {
          // Refused: this id is unused or belongs to a save with other content, so the next
          // attempt is a new entry. An unexpected error may have followed a commit: keep the
          // id, so the server can recognise the repeat.
          const refused = !!r?.error && r.error.code !== "INTERNAL_ERROR";
          keep.push({ ...sent[i], ...(refused ? { clientId: newClientId() } : {}), error: batchErrorText(r?.error?.code, r?.error?.message) });
          const code = r?.error?.code;
          if (code === "DISPATCH_STATUS_WARNING" || code === "DISPATCH_WARNING_STALE" || code === "EQUIPMENT_STATUS_CHANGED" || code === "EQUIPMENT_NOT_AVAILABLE") {
            refresh.push(sent[i].equipmentId);
          }
        }
      }
      if (ok.length > 0) {
        setLastWard(wardId);
        bumpWardUsage(wardId);
        rememberJob();
        setNote("");
        if (okIds.length > 0) setUndo({ ids: okIds, labels: okLabels, seconds: UNDO_WINDOW_SECONDS.dispatch, kind: "dispatch" });
      }
      setDone(ok);
      settleItems(atConfirm, keep);
      // A status that changed since the scan needs a fresh check before the retry.
      await Promise.all(
        refresh.map(async (id) => {
          try {
            const fresh = await getDispatchCheck(id);
            if (touchesDevice(unsent, id, fresh.open_transaction_id)) {
              // Never offer "dispatch again" over a receipt that is only waiting to be sent.
              patch(id, { error: UNSENT_DEVICE_MESSAGE });
              return;
            }
            if (fresh.warning === "decommissioned" || !fresh.dispatchable) {
              const gone = keep.find((k) => k.equipmentId === id);
              setItems((prev) => prev.filter((i) => i.equipmentId !== id));
              setNotice(`⛔ ${gone?.bcm ?? ""} ปลดระวางแล้ว ไม่ถูกเพิ่ม`);
            } else {
              patch(id, { check: fresh });
            }
          } catch {
            /* keep the old check; the operator can remove and re-scan */
          }
        }),
      );
    } catch (err) {
      setNotice(saveErrorMessage(err, "เบิกเครื่องมือไม่สำเร็จ", { repeatIsSafe: true }));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      setSavingIds([]);
    }
  };

  const receiptItem = items.find((i) => i.equipmentId === receiptFor) ?? null;

  return (
    <div className="mx-auto flex max-w-md flex-col gap-3 pb-6">
      {offline && <OfflineStaleGate />}
      <PageTitle accent="borrow">เบิกจ่ายเครื่องมือ</PageTitle>

      <WardSection
        title="หอผู้ป่วย"
        contactLabel="ชื่อผู้รับ"
        wards={wards}
        wardId={wardId}
        onWardChange={setWardId}
        suggestKind="dispatch"
        contact={contact}
        onContact={setContact}
        collapsed={wardCollapsed}
        onExpand={() => setWardCollapsed(false)}
      />

      <section data-testid="scan-card" className={`surface rounded-xl border p-3 ${ENTRY_ACCENT.borrow.border}`} aria-label="สแกนเครื่อง">
        <ScanCountHeading count={items.length} />
        <ScanBar onBcm={addByBcm} onQr={(r) => addByQr(r)} busy={adding} offline={offline} onScanningChange={setWardCollapsed} />
        {notice && (
          <p role="alert" className="mt-2 rounded-lg bg-status-repair/10 px-3 py-2 text-sm text-status-repair">
            {notice}
          </p>
        )}
        {inlineMsg && (
          <p role="status" className="mt-2 rounded-lg bg-status-available/10 px-3 py-2 text-sm text-status-available">
            {inlineMsg}
          </p>
        )}
        <ul className="mt-2 flex flex-col gap-1.5">
          {items.map((it) => {
            const open = editing === it.equipmentId;
            const warn = isWarning(it.check);
            return (
              <li key={it.equipmentId} className="flex scroll-mb-32 scroll-mt-24 flex-col gap-1">
                <DeviceRow
                  bcm={it.bcm}
                  name={it.name}
                  source={it.source}
                  warn={warn}
                  summary={rowSummary(it)}
                  ariaLabel={`แก้ไข ${it.bcm}`}
                  open={open}
                  onClick={(row) => toggle(it.equipmentId, row)}
                />
                {open && (
                  <ItemEditPanel
                    bcm={it.bcm}
                    statusLine={
                      (it.kind === "cryo_cuff" || warn) && <>
                        {it.kind === "cryo_cuff" ? "Cryo-Cuff" : "ตรวจสภาพอุปกรณ์"}
                        {it.check?.warning === "already_dispatched" && (
                          <span className="text-amber-400">
                            {" "}
                            · ⚠ ถูกจ่ายไป {it.check.current_ward_name ?? "-"} ยังไม่รับคืน (เบิกซ้ำจะปิดรายการเดิม)
                          </span>
                        )}
                        {it.check?.warning === "defective" && (
                          <span className="text-amber-400"> · ⚠ เครื่องนี้ถูกแจ้งเสีย (ยืนยันเพื่อเบิกต่อ)</span>
                        )}
                      </>
                    }
                    onRemove={() => remove(it.equipmentId)}
                    onDone={() => setEditing(null)}
            locked={savingIds.includes(it.equipmentId)}
                    extraSlot={<HnField value={it.hn} onChange={(hn) => patch(it.equipmentId, { hn })} />}
                  >
                    <ChecksEditor compact checks={it.checks} onChange={(c) => patch(it.equipmentId, { checks: c })} />
                  </ItemEditPanel>
                )}
                {it.check?.warning === "already_dispatched" && (
                  <div role="alert" className="flex items-center gap-2 rounded-lg border border-amber-500/60 bg-amber-500/10 px-3 py-2 text-sm">
                    <span className="min-w-0 flex-1">เครื่องนี้อยู่ที่ {it.check.current_ward_name ?? "-"} — รับคืนแทน?</span>
                    <button
                      type="button"
                      disabled={savingIds.includes(it.equipmentId)}
                      onClick={() => setReceiptFor(it.equipmentId)}
                      className="min-h-11 whitespace-nowrap rounded-md bg-status-available px-3 text-xs font-medium text-white"
                    >
                      รับคืนแทน
                    </button>
                  </div>
                )}
                {it.error && (
                  <p role="alert" className="px-1 text-xs text-status-repair">
                    ✗ {it.bcm}: {it.error}
                  </p>
                )}
                {offline && !it.check && !open && (
                  <p className="px-1 text-xs text-[var(--text-muted)]">ตรวจสอบสถานะไม่ได้ (ออฟไลน์)</p>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <input
        aria-label="หมายเหตุ (ไม่บังคับ)"
        placeholder="หมายเหตุ (ไม่บังคับ)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        disabled={submitting}
        className="h-10 w-full rounded-lg border border-[var(--border)] bg-transparent px-3 text-sm"
      />

      {done.length > 0 && (
        <ul aria-label="ผลการเบิก" className="rounded-lg border border-status-available/40 bg-status-available/10 p-2 text-sm">
          {done.map((d) => (
            <li key={d.bcm} className="text-status-available">
              ✓ {d.bcm} {d.ref && `(${d.ref})`}
            </li>
          ))}
        </ul>
      )}
      {queuedCount > 0 && (
        <p role="status" className="rounded-lg border border-[var(--border)] p-2 text-sm">
          🕓 บันทึกในเครื่องแล้ว {queuedCount} เครื่อง — รอส่งเมื่อออนไลน์
        </p>
      )}

      <div className="flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={() => void submit()}
          disabled={submitting || items.length === 0 || !wardId}
          data-testid="confirm-button" className={`w-full sm:w-auto sm:min-w-[12rem] sm:px-6 rounded-xl py-3 text-base font-semibold text-white disabled:opacity-50 ${ENTRY_ACCENT.borrow.button}`}
        >
          {submitting ? "กำลังบันทึก..." : `ยืนยันการเบิกจ่าย (${items.length} เครื่อง)`}
        </button>
        {!wardId && items.length > 0 && <p className="text-xs text-amber-400">กรุณาเลือกหอผู้ป่วย</p>}
        <p className="text-xs text-[var(--text-muted)]">เวลาและกะบันทึกอัตโนมัติ</p>
      </div>
      {receiptItem && (
        <QuickReceiptModal
          equipmentId={receiptItem.equipmentId}
          bcm={receiptItem.bcm}
          name={receiptItem.name}
          transactionId={receiptItem.check?.open_transaction_id ?? null}
          wardId={receiptItem.check?.current_ward_id ?? null}
          wardName={receiptItem.check?.current_ward_name ?? null}
          kind={receiptItem.kind}
          onClose={() => setReceiptFor(null)}
          onDone={() => receiptDone(receiptItem.equipmentId)}
        />
      )}
      {undo && <UndoToast key={undo.ids.join(",")} {...undo} onClose={() => setUndo(null)} onUndone={({ failedIds }) => setDone((prev) => prev.filter((d) => d.id && failedIds.includes(d.id)))} />}
    </div>
  );
}
