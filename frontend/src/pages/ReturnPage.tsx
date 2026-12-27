import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { CuffsOutstandingPanel } from "@/components/CuffsOutstandingPanel";
import { ChecksEditor } from "@/components/entry/ChecksEditor";
import { CheckGlyphs, ItemEditPanel } from "@/components/entry/ItemEditPanel";
import { fetchEquipmentForBcm, resolveBcmText } from "@/components/entry/lookup";
import { ScanCountHeading } from "@/components/entry/ScanCountHeading";
import { STATUS_LABELS } from "@/components/StatusBadge";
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
import { effectiveCachedEquipment, enqueueOfflineReceipt, listReceiptCandidates, LocalOpError } from "@/offline/localOps";
import { OfflineStoreError } from "@/offline/offlineStore";
import { settleUnsent, touchesDevice, UNSENT_DEVICE_MESSAGE } from "@/offline/syncWorker";
import { apiErrorMessage, saveErrorMessage } from "@/services/api";
import { DefectReasonField } from "@/components/DefectReasonField";
import { defectReasonError } from "@/lib/defectReason";
import { listActiveBorrows, receiptBatch, type ReceiptBatchItem } from "@/services/borrow";
import { batchErrorText, defaultChecks, hasAbnormal, totalCuffs } from "@/services/checks";
import { getDispatchCheck, getEquipment, resolveEquipmentByQr } from "@/services/equipment";
import { saveLatestJobLocal } from "@/lib/latestJobLocal";
import { useAuthStore } from "@/store/authStore";
import { useUiStore } from "@/store/uiStore";
import type { Checks, ChecklistKind, Cuffs, Equipment, EquipmentStatus, EquipmentSource, ReceiptOutcome, TransactionOut } from "@/types";

// Roadmap PR27/PR28 (D3/D4/D7/D10/D11): ward-first multi-equipment receipt.
// Equipment may be received from ANY ward with no warning (only the first
// dispatch ward is recorded). Each item carries receipt checks + outcome and,
// for Cryo-Cuff, the cuffs handed back (default = issued; fewer = partial).
// Roadmap PR8B/ADR-006: the outcome is the operator's explicit choice
// (usable/defective); the checks only trigger a prompt, never an auto-change.
/** A scanned device that is already available at the pool: shown as a warning row, never submitted as a receipt. */
interface PoolItem {
  equipmentId: string;
  bcm: string;
  name: string;
  source?: EquipmentSource;
}

export interface ReceiptItem {
  equipmentId: string;
  transactionId: string;
  bcm: string;
  name: string;
  kind: ChecklistKind;
  issuedCuffs: Cuffs | null;
  checks: Checks;
  outcome: ReceiptOutcome;
  /** D41: required when the outcome is defective. */
  defectReason?: string;
  wardName?: string | null;
  /** Roadmap PR33 (D14): source badge (DEMO / ยืม). */
  source?: EquipmentSource;
  error?: string;
}

const OUTCOMES: { value: ReceiptOutcome; label: string; cls: string }[] = [
  { value: "usable", label: "ใช้งานได้", cls: "border-status-available bg-status-available/10" },
  { value: "defective", label: "เสีย", cls: "border-status-repair bg-status-repair/10" },
];

/** The receipt was refused because its dispatch is no longer the device's open one. */
const OUTDATED_CODES = new Set([
  "TRANSACTION_ALREADY_RETURNED",
  "TRANSACTION_CLOSED_BY_REDISPATCH",
  "TRANSACTION_VOIDED",
  "RECEIPT_RACE_LOST",
]);

function cuffsOf(c: Checks): Cuffs | null {
  return c.kind === "cryo_cuff" ? c.cuffs : null;
}

const problem = (code: string, reason: string, message: string): ScanOutcome => ({ code, problem: reason, message });

export function ReturnPage() {
  const [searchParams] = useSearchParams();
  const presetEquipmentId = searchParams.get("equipment_id");
  const offline = useOfflineMode();
  const { wards } = useWardRefs(offline);
  const bumpWardUsage = useUiStore((s) => s.bumpWardUsage);
  const setLastWard = useUiStore((s) => s.setLastWard);

  const queryClient = useQueryClient();
  const submittingRef = useRef(false);
  const [tab, setTab] = useState<"receive" | "cuffs">("receive");
  const [wardId, setWardId] = useState("");
  const [contact, setContact] = useState("");
  const userId = useAuthStore((s) => s.user?.id);
  const latestQc = useQueryClient();
  // Owner 2026-12-21: remember this job on the device for the offline "งานล่าสุด" bar.
  const rememberJob = () => {
    const w = wards.find((x) => x.id === wardId);
    if (!w) return;
    saveLatestJobLocal(userId, "receipt", { ward_id: w.id, ward_name: w.name, contact_name: contact.trim() || null });
    void latestQc.invalidateQueries({ queryKey: ["latest-job", "receipt"] });
  };
  // Same as Borrow: the ward card folds to one line while the camera is open.
  const [wardCollapsed, setWardCollapsed] = useState(false);
  const [note, setNote] = useState("");
  const [items, setItems] = useState<ReceiptItem[]>([]);
  const { editing, setEditing, toggle } = useItemPanel();
  const [notice, setNotice] = useState<string | null>(null);
  // Why the confirm button saved nothing; shown right above it.
  const [blocked, setBlocked] = useState<string | null>(null);
  const [done, setDone] = useState<{ id?: string; bcm: string; ref: string }[]>([]);
  const [queuedCount, setQueuedCount] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  // Devices in the running save. Ones scanned after confirm are not in it and stay editable.
  const [savingIds, setSavingIds] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [showOpen, setShowOpen] = useState(false);
  // A scanned device that is already at the pool is flagged "อยู่ในคลัง" (no switch-to-dispatch suggestion).
  const [poolItems, setPoolItems] = useState<PoolItem[]>([]);
  // D28 layer 2: undo window of the last online save (never set for queued offline ops).
  const [undo, setUndo] = useState<UndoTarget | null>(null);
  const itemsRef = useRef<ReceiptItem[]>([]);
  itemsRef.current = items;
  const wardsRef = useRef(wards);
  wardsRef.current = wards;
  const poolRef = useRef<PoolItem[]>([]);
  poolRef.current = poolItems;
  useDirtyForm(items.length > 0);
  useEffect(() => setBlocked(null), [wardId, contact]);
  useLeaveWarning(items.length);

  const ward = wards.find((w) => w.id === wardId);
  const { data: active } = useQuery({
    queryKey: ["active-borrows"],
    queryFn: listActiveBorrows,
    enabled: !offline && !!wardId,
  });
  const wardOpen = (active ?? []).filter((t) => t.ward_id === wardId && !itemsRef.current.some((i) => i.transactionId === t.id));

  const toItem = (
    eq: Pick<Equipment, "id" | "bcm_code" | "asset_number" | "equipment_name" | "equipment_source">,
    tx: { id: string; kind: ChecklistKind; issued: Cuffs | null; wardName?: string | null },
  ): ReceiptItem => ({
    equipmentId: eq.id,
    transactionId: tx.id,
    bcm: eq.bcm_code ?? eq.asset_number ?? eq.equipment_name,
    name: eq.equipment_name,
    kind: tx.kind,
    issuedCuffs: tx.issued,
    checks: defaultChecks(tx.kind, tx.issued ?? undefined),
    outcome: "usable",
    wardName: tx.wardName,
    source: eq.equipment_source,
  });

  // Someone else received (and maybe dispatched again) these devices after they were
  // scanned here: show what is true now instead of an entry that can never be saved.
  const refreshOutdated = async (outdated: ReceiptItem[]): Promise<boolean> => {
    if (outdated.length === 0) return true;
    try {
      const open = await queryClient.fetchQuery({ queryKey: ["active-borrows"], queryFn: listActiveBorrows, staleTime: 0 });
      const gone = new Set<string>();
      const replaced = new Map<string, ReceiptItem>();
      for (const it of outdated) {
        const tx = open.find((t) => t.equipment.id === it.equipmentId);
        if (!tx) gone.add(it.transactionId);
        else if (tx.id !== it.transactionId) {
          const kind = tx.checklist_kind ?? it.kind;
          const issued = tx.dispatch_checks?.kind === "cryo_cuff" ? tx.dispatch_checks.cuffs : null;
          const ward = wardsRef.current.find((w) => w.id === tx.ward_id)?.name;
          replaced.set(it.transactionId, {
            ...it,
            transactionId: tx.id,
            kind,
            issuedCuffs: issued,
            checks: kind === "standard" && it.kind === kind ? it.checks : defaultChecks(kind, issued ?? undefined),
            error: `ถูกรับคืนแล้วและจ่ายใหม่ไป ${ward ?? "หอผู้ป่วยอื่น"} ถ้าเครื่องอยู่กับคุณจริง กดยืนยันอีกครั้ง`,
          });
        }
      }
      setItems((prev) => prev.filter((i) => !gone.has(i.transactionId)).map((i) => replaced.get(i.transactionId) ?? i));
      if (gone.size > 0) {
        const names = outdated.filter((i) => gone.has(i.transactionId)).map((i) => i.bcm);
        setNotice(`${names.join(", ")} มีการรับคืนไปแล้ว ไม่ต้องรับซ้ำ (นำออกจากรายการแล้ว)`);
      }
      return true;
    } catch {
      return false; // the entries stay as they were; the operator can remove and rescan
    }
  };

  const addEquipment = useCallback(
    async (eq: Pick<Equipment, "id" | "bcm_code" | "asset_number" | "equipment_name" | "equipment_source"> & { status?: EquipmentStatus }) => {
      const label = eq.bcm_code ?? eq.asset_number ?? eq.equipment_name;
      // A device shown as "อยู่ในคลัง" is looked up again: it may have been dispatched since.
      if (poolRef.current.some((p) => p.equipmentId === eq.id)) setPoolItems((prev) => prev.filter((p) => p.equipmentId !== eq.id));
      const listed = itemsRef.current.find((i) => i.equipmentId === eq.id);
      if (listed) {
        if (!offline) {
          // Scanned again because something looked wrong: check it is still the same dispatch.
          const openId = (await getDispatchCheck(eq.id)).open_transaction_id;
          if (openId !== undefined && openId !== listed.transactionId) {
            if (!(await refreshOutdated([listed]))) {
              const m = `⛔ ${label} ตรวจสถานะล่าสุดไม่สำเร็จ กรุณาสแกนใหม่`;
              setNotice(m);
              return problem(label, "ตรวจสถานะไม่สำเร็จ", m);
            }
            return problem(label, "สถานะเปลี่ยน", `⚠ ${label} สถานะเปลี่ยนไปหลังสแกนครั้งก่อน อัพเดทแล้ว`);
          }
        }
        // D28 layer 1: a device scanned twice in one batch is flagged at once, never added twice.
        const m = `⚠ ${label} สแกนซ้ำ อยู่ในรายการแล้ว`;
        setNotice(m);
        return problem(label, "สแกนซ้ำ", m);
      }
      let item: ReceiptItem | null = null;
      if (offline) {
        const cand = (await listReceiptCandidates()).find((c) => c.equipment_id === eq.id);
        if (cand) item = toItem(eq, { id: cand.transaction_id, kind: cand.checklist_kind, issued: cand.cuffs_issued, wardName: cand.ward_name });
      } else {
        const unsent = await settleUnsent();
        // The device's own state is always read fresh; the list below may be up to 30 s old.
        const now = await getDispatchCheck(eq.id);
        if (touchesDevice(unsent, eq.id, now.open_transaction_id)) {
          const m = `⛔ ${label} ${UNSENT_DEVICE_MESSAGE}`;
          setNotice(m);
          return problem(label, "ยังส่งไม่เสร็จ", m);
        }
        // Cached open-transaction list (shared with the ward list): one fetch, not one per scan.
        const open = await queryClient.fetchQuery({ queryKey: ["active-borrows"], queryFn: listActiveBorrows, staleTime: 30_000 });
        let tx: TransactionOut | undefined = open.find((t) => t.equipment.id === eq.id);
        if (!tx || (now.open_transaction_id !== undefined && now.open_transaction_id !== tx.id)) {
          // The cached list can predate a dispatch or receipt made moments ago (another
          // device, or this one): refetch ONCE before declaring "not dispatched", and
          // never go on with a transaction that is no longer the device's open one.
          const fresh = await queryClient.fetchQuery({ queryKey: ["active-borrows"], queryFn: listActiveBorrows, staleTime: 0 });
          tx = fresh.find((t) => t.equipment.id === eq.id);
        }
        if (tx) {
          const kind: ChecklistKind = tx.checklist_kind ?? now.checklist_kind;
          const issued = tx.dispatch_checks?.kind === "cryo_cuff" ? tx.dispatch_checks.cuffs : null;
          item = toItem(eq, { id: tx.id, kind, issued });
        }
      }
      if (!item) {
        // D28: online only, and from a fresh server status (a cached/stale one must not prompt).
        let fresh: EquipmentStatus | undefined;
        if (!offline) {
          try {
            fresh = (await getEquipment(eq.id)).status;
          } catch {
            fresh = undefined;
          }
        }
        if (!offline && fresh === "available_at_pool") {
          setNotice(null);
          setPoolItems((prev) =>
            prev.some((p) => p.equipmentId === eq.id) ? prev : [...prev, { equipmentId: eq.id, bcm: label, name: eq.equipment_name, source: eq.equipment_source }],
          );
          return problem(label, "ยังไม่ได้ถูกจ่ายออก", `${label} ยังไม่ได้ถูกจ่ายออก ต้องเลือกสลับไปเบิก`);
        }
        const m = `⛔ ${label} ไม่ได้ถูกจ่ายออกไป ไม่ถูกเพิ่ม`;
        setNotice(m);
        return problem(label, "ไม่ได้ถูกจ่ายออก", m);
      }
      setNotice(null);
      setDone([]);
      const add = item;
      setItems((prev) => (prev.some((i) => i.equipmentId === eq.id) ? prev : [...prev, add]));
      // A receipt expects the device to be out at a ward; any other status would be flagged red.
      const st: EquipmentStatus = "issued_to_ward";
      return { code: label, detail: STATUS_LABELS[st], detailBad: st !== "issued_to_ward" } satisfies ScanOutcome;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [offline, queryClient],
  );

  const addById = useCallback(
    async (id: string, typedBcm?: string) => {
      setAdding(true);
      try {
        const eq = offline
          ? (await effectiveCachedEquipment(id)).equipment
          : typedBcm
            ? await fetchEquipmentForBcm(typedBcm, { id, bcm_code: typedBcm }, getEquipment)
            : await getEquipment(id);
        if (!eq) {
          const m = `⛔ ไม่พบเครื่อง ${typedBcm} ไม่ถูกเพิ่ม`;
          setNotice(m);
          return problem(typedBcm ?? "", "ไม่พบ", m);
        }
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
        const r = await addById(s.id, text);
        // addById has no typed code for a failed lookup; label it with what was typed.
        return r && typeof r === "object" && !r.code ? { ...r, code: text } : r;
      } catch (err) {
        const m = `⛔ ${apiErrorMessage(err, `ไม่พบเครื่อง ${text}`)} ไม่ถูกเพิ่ม`;
        setNotice(m);
        return problem(text, "ไม่พบ", m);
      } finally {
        setAdding(false);
      }
    },
    [offline, addById],
  );

  const addByQr = useCallback(
    async (raw: string) => {
      try {
        return await addEquipment(await resolveEquipmentByQr(raw));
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

  const patch = (id: string, p: Partial<ReceiptItem>) => {
    setBlocked(null);
    setItems((prev) => prev.map((i) => (i.transactionId === id ? { ...i, ...p } : i)));
  };
  const remove = (id: string) => {
    setBlocked(null);
    setItems((prev) => prev.filter((i) => i.transactionId !== id));
    setEditing(null);
  };

  // The answer of a save replaces only what was in the list when confirm was pressed; a
  // device scanned while it was running stays.
  const settleItems = (atConfirm: ReceiptItem[], left: ReceiptItem[]) =>
    setItems((prev) => [...left, ...prev.filter((i) => !atConfirm.some((s) => s.equipmentId === i.equipmentId))]);

  const submit = async () => {
    if (items.length === 0 || submittingRef.current) return;
    // D65: the returning ward and the sender's name are both required.
    const lacking = [!wardId && "เลือกหอผู้ป่วยที่ส่งคืน", !contact.trim() && "ใส่ชื่อผู้ส่งคืน"].filter(Boolean);
    if (lacking.length > 0) {
      setBlocked(`ยังไม่ได้บันทึก: กรุณา${lacking.join(" และ")}`);
      setWardCollapsed(false);
      return;
    }
    // D41: every defective item needs a reason before anything is sent.
    const missing = items.filter((i) => i.outcome === "defective" && defectReasonError(i.defectReason));
    if (missing.length > 0) {
      setItems((prev) =>
        prev.map((i) =>
          missing.includes(i) ? { ...i, error: defectReasonError(i.defectReason) ?? undefined } : { ...i, error: undefined },
        ),
      );
      setEditing(missing[0].transactionId);
      setBlocked(`ยังไม่ได้บันทึกทั้ง ${items.length} เครื่อง: กรุณาระบุเหตุผลที่เสียของ ${missing.map((i) => i.bcm).join(", ")}`);
      return;
    }
    setBlocked(null);
    submittingRef.current = true;
    setSubmitting(true);
    setSavingIds(items.map((i) => i.transactionId));
    setNotice(null);
    const sent = items;
    const contactName = contact.trim() || null;
    try {
      if (offline) {
        const failed: ReceiptItem[] = [];
        let queued = 0;
        for (const it of sent) {
          try {
            await enqueueOfflineReceipt({
              transaction_id: it.transactionId,
              receipt_outcome: it.outcome,
              ...(it.outcome === "defective" ? { defect_reason: it.defectReason?.trim() } : {}),
              notes: note || undefined,
              ward_contact_name: contactName ?? undefined,
              ward_id: wardId || undefined,
              receipt_checks: it.checks,
              ...(cuffsOf(it.checks) ? { cuffs_returned: cuffsOf(it.checks)! } : {}),
            });
            queued += 1;
          } catch (err) {
            failed.push({
              ...it,
              error: err instanceof LocalOpError || err instanceof OfflineStoreError ? err.message : "บันทึกในเครื่องไม่สำเร็จ",
            });
          }
        }
        settleItems(sent, failed);
        setQueuedCount((n) => n + queued);
        if (queued > 0 && wardId) rememberJob();
        return;
      }
      // Scanned while offline, confirmed online: its dispatch may still be in the queue.
      await settleUnsent(undefined, true);
      const payload: ReceiptBatchItem[] = sent.map((it) => ({
        transaction_id: it.transactionId,
        receipt_outcome: it.outcome,
        ...(it.outcome === "defective" ? { defect_reason: it.defectReason?.trim() } : {}),
        checks: it.checks,
        cuffs_returned: cuffsOf(it.checks),
      }));
      const resp = await receiptBatch({
        ward_id: wardId || null,
        ward_contact_name: contactName,
        note: note.trim() || null,
        items: payload,
      });
      const ok: { id?: string; bcm: string; ref: string }[] = [];
      const okIds: string[] = [];
      const okLabels: string[] = [];
      const keep: ReceiptItem[] = [];
      const outdated: ReceiptItem[] = [];
      sent.forEach((it, i) => {
        const r = resp.results.find((x) => x.index === i);
        if (r?.ok) {
          const tid = r.transaction_id ?? it.transactionId;
          ok.push({ id: tid, bcm: it.bcm, ref: r.transaction_no ?? "" });
          okIds.push(tid);
          okLabels.push(it.bcm);
        } else {
          keep.push({ ...it, error: batchErrorText(r?.error?.code, r?.error?.message) });
          if (r?.error && OUTDATED_CODES.has(r.error.code)) outdated.push(it);
        }
      });
      if (ok.length > 0) {
        if (wardId) {
          setLastWard(wardId);
          bumpWardUsage(wardId);
          rememberJob();
        }
        setNote("");
        if (okIds.length > 0) setUndo({ ids: okIds, labels: okLabels, seconds: UNDO_WINDOW_SECONDS.receipt, kind: "receipt" });
        void queryClient.invalidateQueries({ queryKey: ["active-borrows"] });
      }
      setDone(ok);
      settleItems(sent, keep);
      await refreshOutdated(outdated);
    } catch (err) {
      setNotice(saveErrorMessage(err, "รับคืนเครื่องมือไม่สำเร็จ", { repeatIsSafe: true }));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      setSavingIds([]);
    }
  };

  return (
    <div className="mx-auto flex max-w-md flex-col gap-3 pb-6">
      {offline && <OfflineStaleGate />}
      <PageTitle accent="return">รับคืนเครื่องมือ</PageTitle>

      <div role="tablist" className="grid grid-cols-2 gap-2">
        {(
          [
            ["receive", "รับคืนเครื่อง"],
            ["cuffs", "รับ Cuff ค้าง"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`min-h-11 rounded-lg px-3 py-2 text-sm font-medium ${tab === k ? ENTRY_ACCENT.return.tab : "surface"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "cuffs" ? (
        <CuffsOutstandingPanel offline={offline} />
      ) : (
        <>
          <WardSection
            title="หอผู้ป่วยที่ส่งคืน"
            contactLabel="ชื่อผู้ส่งคืน"
            wards={wards}
            wardId={wardId}
            onWardChange={setWardId}
            suggestKind="receipt"
            contact={contact}
            onContact={setContact}
            collapsed={wardCollapsed}
            onExpand={() => setWardCollapsed(false)}
          />

          {!offline && wardId && ward && (
            <section className="surface rounded-xl border p-3">
              <button
                type="button"
                aria-expanded={showOpen}
                onClick={() => setShowOpen((o) => !o)}
                className="flex min-h-11 w-full items-center justify-between text-sm font-medium"
              >
                <span>
                  เครื่องที่ค้างอยู่ {ward.name} ({wardOpen.length})
                </span>
                <span aria-hidden="true">{showOpen ? "▾" : "▸"}</span>
              </button>
              {showOpen && (
                <ul className="mt-2 flex flex-col gap-1.5">
                  {wardOpen.length === 0 && <li className="text-xs text-[var(--text-muted)]">ไม่มีเครื่องค้าง</li>}
                  {wardOpen.map((t) => (
                    <li key={t.id}>
                      <button
                        type="button"
                        aria-label={`เพิ่ม ${t.equipment.asset_number ?? t.equipment.equipment_name}`}
                        onClick={() => void addById(t.equipment.id)}
                        className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-1.5 text-left text-sm"
                      >
                        <strong data-testid="outstanding-bcm">{t.equipment.bcm_code ?? t.equipment.asset_number ?? t.equipment.equipment_name}</strong>
                        <span className="min-w-0 flex-1 truncate text-xs text-[var(--text-muted)]">{t.equipment.equipment_name}</span>
                        <span aria-hidden="true">＋</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section data-testid="scan-card" className={`surface rounded-xl border p-3 ${ENTRY_ACCENT.return.border}`} aria-label="สแกนเครื่อง">
            <ScanCountHeading count={items.length} />
            <ScanBar onBcm={addByBcm} onQr={(r) => addByQr(r)} busy={adding} offline={offline} onScanningChange={setWardCollapsed} />
            {notice && (
              <p role="alert" className="mt-2 rounded-lg bg-status-repair/10 px-3 py-2 text-sm text-status-repair">
                {notice}
              </p>
            )}
            <ul className="mt-2 flex flex-col gap-1.5">
              {poolItems.map((p) => (
                <li key={`pool-${p.equipmentId}`} className="flex flex-col gap-1">
                  <DeviceRow
                    bcm={p.bcm}
                    name={p.name}
                    source={p.source}
                    warn
                    summary={
                      <>
                        <span className="whitespace-nowrap text-xs font-medium text-amber-400">⚠ อยู่ในคลัง</span>
                        <button
                          type="button"
                          aria-label={`ยกเลิก ${p.bcm}`}
                          onClick={() => setPoolItems((prev) => prev.filter((x) => x.equipmentId !== p.equipmentId))}
                          className="min-h-11 min-w-11 rounded-md border border-[var(--border)] px-2 text-xs"
                        >
                          ยกเลิก
                        </button>
                      </>
                    }
                  />
                </li>
              ))}
              {items.map((it) => {
                const open = editing === it.transactionId;
                const cuffs = cuffsOf(it.checks);
                const partial = !!cuffs && !!it.issuedCuffs && totalCuffs(cuffs) < totalCuffs(it.issuedCuffs);
                return (
                  <li key={it.transactionId} className="flex scroll-mb-32 scroll-mt-24 flex-col gap-1">
                    <DeviceRow
                      bcm={it.bcm}
                      name={it.name}
                      source={it.source}
                      ariaLabel={`แก้ไข ${it.bcm}`}
                      open={open}
                      onClick={(row) => toggle(it.transactionId, row)}
                      summary={
                        <>
                          {partial && <span className="whitespace-nowrap text-xs text-amber-400">Cuff {totalCuffs(cuffs)}/{totalCuffs(it.issuedCuffs)}</span>}
                          {it.outcome === "defective" && <span className="whitespace-nowrap text-xs font-medium text-status-repair">เสีย</span>}
                          <CheckGlyphs checks={it.checks} />
                        </>
                      }
                    />
                    {open && (
                      <ItemEditPanel
                        bcm={it.bcm}
                        statusLine={it.kind === "cryo_cuff" ? "Cryo-Cuff" : undefined}
                        onRemove={() => remove(it.transactionId)}
                        onDone={() => setEditing(null)}
                locked={savingIds.includes(it.transactionId)}
                      >
                        <ChecksEditor
                          compact
                          checks={it.checks}
                          issuedCuffs={it.kind === "cryo_cuff" ? (it.issuedCuffs ?? undefined) : undefined}
                          onChange={(c) => patch(it.transactionId, { checks: c })}
                        />
                        <div>
                          <p className="mb-1 text-xs text-[var(--text-muted)]">ผลการรับคืน</p>
                          <div className="grid grid-cols-2 gap-2">
                            {OUTCOMES.map((o) => (
                              <button
                                key={o.value}
                                type="button"
                                aria-pressed={it.outcome === o.value}
                                onClick={() => patch(it.transactionId, { outcome: o.value })}
                                className={`min-h-11 rounded-lg border px-3 py-2 text-sm ${it.outcome === o.value ? o.cls : "border-[var(--border)]"}`}
                              >
                                {o.label}
                              </button>
                            ))}
                          </div>
                          {it.outcome === "defective" && (
                            <div className="mt-2">
                              <DefectReasonField
                                value={it.defectReason ?? ""}
                                onChange={(v) => patch(it.transactionId, { defectReason: v })}
                              />
                            </div>
                          )}
                          {it.outcome === "usable" && hasAbnormal(it.checks) && (
                            <div role="alert" className="mt-2 rounded-lg border border-amber-500/60 bg-amber-500/10 p-2 text-sm">
                              <p>มีรายการไม่ปกติ – จะเปลี่ยนผลเป็น "เสีย" ไหม?</p>
                              <button
                                type="button"
                                onClick={() => patch(it.transactionId, { outcome: "defective" })}
                                className="mt-1 min-h-11 rounded-md bg-status-repair px-3 text-xs font-medium text-white"
                              >
                                เปลี่ยนเป็น "เสีย"
                              </button>
                            </div>
                          )}
                        </div>
                      </ItemEditPanel>
                    )}
                    {it.error && (
                      <p role="alert" className="px-1 text-xs text-status-repair">
                        ✗ {it.bcm}: {it.error}
                      </p>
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
            <ul aria-label="ผลการรับคืน" className="rounded-lg border border-status-available/40 bg-status-available/10 p-2 text-sm">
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
            {blocked && (
              <p role="alert" className="w-full rounded-lg bg-status-repair/10 px-3 py-2 text-sm text-status-repair">
                {blocked}
              </p>
            )}
            <button
              type="button"
              onClick={() => void submit()}
              disabled={submitting || items.length === 0}
              data-testid="confirm-button" className={`w-full sm:w-auto sm:min-w-[12rem] sm:px-6 rounded-xl py-3 text-base font-semibold text-white disabled:opacity-50 ${ENTRY_ACCENT.return.button}`}
            >
              {submitting ? "กำลังบันทึก..." : `ยืนยันการรับคืน (${items.length} เครื่อง)`}
            </button>
            <p className="text-xs text-[var(--text-muted)]">เวลาและกะบันทึกอัตโนมัติ</p>
          </div>
        </>
      )}
      {undo && <UndoToast key={undo.ids.join(",")} {...undo} onClose={() => setUndo(null)} onUndone={({ failedIds }) => setDone((prev) => prev.filter((d) => d.id && failedIds.includes(d.id)))} />}
    </div>
  );
}
