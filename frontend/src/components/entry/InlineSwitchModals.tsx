import { useEffect, useState, type ReactNode } from "react";

import { ChecksEditor } from "@/components/entry/ChecksEditor";
import { WardSection } from "@/components/entry/WardSection";
import { apiErrorMessage } from "@/services/api";
import { dispatchBatch, listActiveBorrows, receiptBatch } from "@/services/borrow";
import { batchErrorText, defaultChecks } from "@/services/checks";
import { getDispatchCheck } from "@/services/equipment";
import type { Checks, ChecklistKind, Cuffs, Department, ReceiptOutcome, Ward } from "@/types";

// Owner feedback: the "รับคืนแทน" / "จ่ายแทน" switch opens a small modal on the
// SAME page and records the single device through the existing batch services
// (receipt-batch / dispatch-batch), so the host page keeps all its state.
// Nothing here bypasses the dispatch/receipt services.

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div role="dialog" aria-modal="true" aria-label={title} className="surface flex max-h-full w-full max-w-sm flex-col gap-3 overflow-auto rounded-xl border p-4">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold">{title}</h2>
          <button type="button" aria-label="ปิด" onClick={onClose} className="min-h-11 min-w-11 text-lg">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const inputCls = "min-h-11 w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm";

const OUTCOMES: { value: ReceiptOutcome; label: string; cls: string }[] = [
  { value: "usable", label: "ใช้งานได้", cls: "border-status-available bg-status-available/10" },
  { value: "defective", label: "เสีย", cls: "border-status-repair bg-status-repair/10" },
];

export function QuickReceiptModal({
  equipmentId,
  bcm,
  name,
  transactionId,
  wardId,
  wardName,
  kind,
  onClose,
  onDone,
}: {
  equipmentId: string;
  bcm: string;
  name: string;
  transactionId: string | null;
  wardId: string | null;
  wardName: string | null;
  kind: ChecklistKind;
  onClose: () => void;
  onDone: () => void;
}) {
  // Same defaults as the Return page: usable, standard checks all OK, ward optional.
  const [outcome, setOutcome] = useState<ReceiptOutcome>("usable");
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checks, setChecks] = useState<Checks>(() => defaultChecks(kind));
  const [issued, setIssued] = useState<Cuffs | null>(null);
  const [cuffsReady, setCuffsReady] = useState(kind !== "cryo_cuff");

  // Cryo-Cuff: default the returned cuffs to the issued ones; the operator may lower them (partial return).
  useEffect(() => {
    if (kind !== "cryo_cuff") return;
    let live = true;
    void listActiveBorrows()
      .then((list) => {
        if (!live) return;
        const open = list.find((t) => t.equipment.id === equipmentId);
        const iss = open?.dispatch_checks?.kind === "cryo_cuff" ? open.dispatch_checks.cuffs : null;
        setIssued(iss);
        setChecks(defaultChecks(kind, iss ?? undefined));
        setCuffsReady(true);
      })
      .catch((err) => live && setError(apiErrorMessage(err, "โหลดจำนวน Cuff ที่จ่ายไม่สำเร็จ")));
    return () => {
      live = false;
    };
  }, [kind, equipmentId]);

  const submit = async () => {
    if (busy || !cuffsReady) return;
    setBusy(true);
    setError(null);
    try {
      let txId = transactionId;
      if (!txId) {
        const open = (await listActiveBorrows()).find((t) => t.equipment.id === equipmentId);
        if (!open) {
          setError("ไม่พบรายการจ่ายที่ยังเปิดอยู่");
          return;
        }
        txId = open.id;
      }
      const resp = await receiptBatch({
        ward_id: wardId,
        ward_contact_name: contact.trim() || null,
        items: [
          {
            transaction_id: txId ?? undefined,
            receipt_outcome: outcome,
            checks,
            cuffs_returned: checks.kind === "cryo_cuff" ? checks.cuffs : null,
          },
        ],
      });
      const r = resp.results.find((x) => x.index === 0);
      if (!r?.ok) {
        setError(batchErrorText(r?.error?.code, r?.error?.message));
        return;
      }
      onDone();
    } catch (err) {
      setError(apiErrorMessage(err, "รับคืนเครื่องมือไม่สำเร็จ"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="รับคืนเครื่อง" onClose={onClose}>
      <p className="text-sm">
        <strong>{bcm}</strong> <span className="text-[var(--text-muted)]">{name}</span>
        {wardName && <span className="block text-xs text-[var(--text-muted)]">อยู่ที่ {wardName}</span>}
      </p>
      <div>
        <p className="mb-1 text-xs text-[var(--text-muted)]">ผลการรับคืน</p>
        <div className="grid grid-cols-2 gap-2">
          {OUTCOMES.map((o) => (
            <button
              key={o.value}
              type="button"
              aria-pressed={outcome === o.value}
              onClick={() => setOutcome(o.value)}
              className={`min-h-11 rounded-lg border px-3 py-2 text-sm ${outcome === o.value ? o.cls : "border-[var(--border)]"}`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      {kind === "cryo_cuff" && cuffsReady && <ChecksEditor checks={checks} issuedCuffs={issued} onChange={setChecks} />}
      <input aria-label="ชื่อผู้ส่งคืน" placeholder="ชื่อผู้ส่งคืน" value={contact} maxLength={100} onChange={(e) => setContact(e.target.value)} className={inputCls} />
      {error && (
        <p role="alert" className="text-sm text-status-repair">
          {error}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onClose} className="min-h-11 rounded-lg border border-[var(--border)] px-3 text-sm">
          ยกเลิก
        </button>
        <button type="button" disabled={busy || !cuffsReady} onClick={() => void submit()} className="min-h-11 rounded-lg bg-status-available px-3 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? "กำลังบันทึก..." : "ยืนยันการรับคืน"}
        </button>
      </div>
    </Modal>
  );
}

export function QuickDispatchModal({
  equipmentId,
  bcm,
  name,
  wards,
  departments,
  onClose,
  onDone,
}: {
  equipmentId: string;
  bcm: string;
  name: string;
  wards: Ward[];
  departments: Department[];
  onClose: () => void;
  onDone: (wardName: string) => void;
}) {
  const [wardId, setWardId] = useState("");
  const [contact, setContact] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checks, setChecks] = useState<Checks | null>(null);

  // Know the checklist kind up front so a Cryo-Cuff can have its cuffs entered before dispatch.
  useEffect(() => {
    let live = true;
    void getDispatchCheck(equipmentId)
      .then((c) => live && setChecks(defaultChecks(c.checklist_kind)))
      .catch((err) => live && setError(apiErrorMessage(err, "โหลดรายการตรวจของเครื่องไม่สำเร็จ")));
    return () => {
      live = false;
    };
  }, [equipmentId]);

  const submit = async () => {
    if (busy || !wardId || !checks) return;
    setBusy(true);
    setError(null);
    try {
      // Fresh check: the kind of accessory checklist, and a guard that it is still at the pool.
      const check = await getDispatchCheck(equipmentId);
      if (check.warning || !check.dispatchable) {
        setError("เครื่องนี้ไม่พร้อมจ่าย สถานะเปลี่ยนไป กรุณาตรวจสอบอีกครั้ง");
        return;
      }
      if (checks.kind !== check.checklist_kind) {
        // Never fall back to default checks: reload so the operator re-enters the right form.
        setChecks(defaultChecks(check.checklist_kind));
        setError("ชนิดรายการตรวจของเครื่องเปลี่ยนไป กรุณาตรวจสอบรายการแล้วยืนยันอีกครั้ง");
        return;
      }
      const resp = await dispatchBatch({
        ward_id: wardId,
        ward_contact_name: contact.trim() || null,
        phone: phone.trim() || null,
        items: [{ equipment_id: equipmentId, checks }],
      });
      const r = resp.results.find((x) => x.index === 0);
      if (!r?.ok) {
        setError(batchErrorText(r?.error?.code, r?.error?.message));
        return;
      }
      onDone(wards.find((w) => w.id === wardId)?.name ?? "");
    } catch (err) {
      setError(apiErrorMessage(err, "จ่ายเครื่องมือไม่สำเร็จ"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="จ่ายเครื่อง" onClose={onClose}>
      <p className="text-sm">
        <strong>{bcm}</strong> <span className="text-[var(--text-muted)]">{name}</span>
      </p>
      <WardSection
        title="หอผู้ป่วยที่รับ"
        contactLabel="ชื่อผู้รับ"
        wards={wards}
        departments={departments}
        wardId={wardId}
        onWardChange={setWardId}
        contact={contact}
        onContact={setContact}
        phone={phone}
        onPhone={setPhone}
      />
      {checks?.kind === "cryo_cuff" && <ChecksEditor checks={checks} onChange={setChecks} />}
      {error && (
        <p role="alert" className="text-sm text-status-repair">
          {error}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onClose} className="min-h-11 rounded-lg border border-[var(--border)] px-3 text-sm">
          ยกเลิก
        </button>
        <button type="button" disabled={busy || !wardId || !checks} onClick={() => void submit()} className="min-h-11 rounded-lg bg-status-borrowed px-3 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? "กำลังบันทึก..." : "ยืนยันการจ่าย"}
        </button>
      </div>
    </Modal>
  );
}
