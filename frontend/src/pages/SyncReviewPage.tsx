import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { OtherUsersOutboxPanel } from "@/components/OtherUsersOutboxPanel";
import { SyncStatsPanel } from "@/components/SyncStatsPanel";
import { SyncTimelinePanel } from "@/components/SyncTimelinePanel";
import { canReviewSyncConflicts, useAuth } from "@/hooks/useAuth";
import { apiErrorCode, apiErrorMessage } from "@/services/api";
import {
  applySyncConflictNow,
  dismissAllSheetSyncConflicts,
  dismissSyncConflict,
  fetchReopenSheetSyncCount,
  fetchSheetSyncOpenCount,
  fetchSyncConflicts,
  reopenAllSheetSyncConflicts,
  reopenSyncConflict,
  type DismissReason,
  type SyncConflictItem,
} from "@/services/syncReview";
import { ResultCodeBadge } from "@/components/ResultCodeBadge";
import {
  bangkokDateToIso,
  DISMISS_REASON_LABELS,
  dismissedMetaLine,
  opTypeLabel,
  REOPEN_WINDOW_LABELS,
  resultCodeLabel,
  sinceForWindow,
  type ReopenWindow,
} from "@/utils/syncReviewLabels";

export const SYNC_CONFLICTS_KEY = ["sync-conflicts"] as const;

const ALREADY_RETURNED = "TRANSACTION_ALREADY_RETURNED";

type Pending = { kind: "dismiss" | "apply" | "reopen"; item: SyncConflictItem } | null;

function fmt(iso: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "-" : d.toLocaleString("th-TH");
}

export function SyncReviewPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const allowed = canReviewSyncConflicts(user);
  const isAdmin = user?.role === "administrator";
  const [view, setView] = useState<"open" | "dismissed">("open");
  const showDismissed = isAdmin && view === "dismissed";
  const [dismissedFrom, setDismissedFrom] = useState("");
  const resolvedFrom = showDismissed ? bangkokDateToIso(dismissedFrom) : undefined;
  const query = useQuery({
    queryKey: showDismissed ? [...SYNC_CONFLICTS_KEY, "dismissed", resolvedFrom ?? ""] : SYNC_CONFLICTS_KEY,
    queryFn: () =>
      fetchSyncConflicts(
        showDismissed
          ? { limit: 100, status: "dismissed", ...(resolvedFrom ? { resolved_from: resolvedFrom } : {}) }
          : { limit: 100 },
      ),
    enabled: allowed,
  });
  const sheetCount = useQuery({
    queryKey: ["sync-conflicts-sheet-count"],
    queryFn: fetchSheetSyncOpenCount,
    enabled: allowed && isAdmin,
  });
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkReopenOpen, setBulkReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [reopenWindow, setReopenWindow] = useState<ReopenWindow>("today");
  const [reopenOpenedAt, setReopenOpenedAt] = useState(() => new Date());
  const reopenSince = sinceForWindow(reopenWindow, reopenOpenedAt);
  const reopenPreview = useQuery({
    queryKey: [...SYNC_CONFLICTS_KEY, "reopen-count", reopenWindow, reopenOpenedAt.getTime()],
    queryFn: () => fetchReopenSheetSyncCount(reopenSince),
    enabled: allowed && isAdmin && bulkReopenOpen,
  });
  const [pending, setPending] = useState<Pending>(null);
  const [reason, setReason] = useState<DismissReason | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [timelineFor, setTimelineFor] = useState<string | null>(null);
  const [messageKind, setMessageKind] = useState<"success" | "warning">("success");

  if (!allowed) {
    return <p className="p-4 text-sm">คุณไม่มีสิทธิ์เข้าถึงหน้านี้</p>;
  }

  const close = () => {
    setPending(null);
    setReason("");
    setNote("");
    setReopenReason("");
    setError(null);
  };

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: SYNC_CONFLICTS_KEY });
    await qc.invalidateQueries({ queryKey: ["sync-conflicts-count"] });
    await qc.invalidateQueries({ queryKey: ["sync-conflicts-sheet-count"] });
  };

  const submitBulk = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await dismissAllSheetSyncConflicts();
      setMessageKind("success");
      setMessage(`ปิดรายการจาก Sheet Sync แล้ว ${res.dismissed} รายการ`);
      setBulkOpen(false);
      await refresh();
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const submitBulkReopen = async () => {
    if (busy || !reopenReason.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await reopenAllSheetSyncConflicts(reopenReason.trim(), reopenSince);
      setMessageKind("success");
      setMessage(`เปิดคืนรายการ Sheet Sync แล้ว ${res.reopened} รายการ`);
      setBulkReopenOpen(false);
      setReopenReason("");
      await refresh();
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!pending || busy) return;
    if (pending.kind === "dismiss" && !reason) return;
    if (pending.kind === "reopen" && !reopenReason.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (pending.kind === "dismiss") {
        await dismissSyncConflict(pending.item.op_id, reason as DismissReason, note.trim() || undefined);
        setMessageKind("success");
        setMessage("ปิดรายการเรียบร้อยแล้ว");
      } else if (pending.kind === "reopen") {
        await reopenSyncConflict(pending.item.op_id, reopenReason.trim());
        setMessageKind("success");
        setMessage("เปิดคืนรายการเรียบร้อยแล้ว");
      } else {
        await applySyncConflictNow(pending.item.op_id);
        setMessageKind("success");
        setMessage("บันทึกรายการเรียบร้อยแล้ว");
      }
      close();
      await refresh();
    } catch (e) {
      const code = apiErrorCode(e);
      if (code === "SYNC_OP_NOT_RESOLVABLE") {
        setMessageKind("success");
        setMessage("รายการนี้ถูกดำเนินการไปแล้ว รีเฟรชรายการให้แล้ว");
        close();
        await refresh();
      } else if (code === "SYNC_APPLY_FAILED") {
        setMessageKind("warning");
        setMessage("บันทึกไม่ได้ สถานะเครื่องเปลี่ยนไปแล้ว รายการยังรอตรวจสอบ");
        close();
        await refresh();
      } else {
        setError(apiErrorMessage(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const items = query.data?.items ?? [];

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">ตรวจสอบรายการออฟไลน์</h1>
      <OtherUsersOutboxPanel />
      {message && (
        <p
          role="status"
          data-testid="sync-review-message"
          className={`rounded-lg px-3 py-2 text-sm ${
            messageKind === "warning" ? "bg-status-repair/15 text-status-repair" : "bg-status-available/15"
          }`}
        >
          {message}
        </p>
      )}
      {user?.role === "administrator" && <SyncStatsPanel />}
      {isAdmin && (
        <div role="tablist" className="flex gap-2 text-sm">
          <button
            role="tab"
            aria-selected={view === "open"}
            className={`rounded-lg border px-3 py-1 ${view === "open" ? "font-semibold" : ""}`}
            onClick={() => setView("open")}
          >
            รอตรวจสอบ
          </button>
          <button
            role="tab"
            aria-selected={view === "dismissed"}
            className={`rounded-lg border px-3 py-1 ${view === "dismissed" ? "font-semibold" : ""}`}
            onClick={() => setView("dismissed")}
          >
            ที่ปิดแล้ว
          </button>
        </div>
      )}
      {showDismissed && (
        <label className="block text-sm">
          ปิดตั้งแต่วันที่
          <input
            type="date"
            className="ml-2 rounded-lg border p-1"
            value={dismissedFrom}
            onChange={(e) => setDismissedFrom(e.target.value)}
          />
        </label>
      )}
      {showDismissed && items.length > 0 && (
        <button
          className="rounded-lg border px-3 py-1 text-sm"
          onClick={() => {
            setError(null);
            setReopenReason("");
            setReopenWindow("today");
            setReopenOpenedAt(new Date());
            setBulkReopenOpen(true);
          }}
        >
          เปิดคืนรายการ Sheet Sync ที่ปิดไว้
        </button>
      )}
      {isAdmin && !showDismissed && (sheetCount.data ?? 0) > 0 && (
        <button
          className="rounded-lg border px-3 py-1 text-sm"
          onClick={() => {
            setError(null);
            setBulkOpen(true);
          }}
        >
          ปิดรายการจาก Sheet Sync ทั้งหมด ({sheetCount.data})
        </button>
      )}
      {timelineFor && (
        <SyncTimelinePanel equipmentId={timelineFor} onClose={() => setTimelineFor(null)} onChanged={refresh} />
      )}
      {query.isLoading && <p className="text-sm text-[var(--text-muted)]">กำลังโหลด...</p>}
      {query.isError && (
        <p role="alert" className="text-sm text-status-repair">
          {apiErrorMessage(query.error)}
        </p>
      )}
      {query.data && items.length === 0 && <p className="text-sm text-[var(--text-muted)]">{showDismissed ? "ไม่มีรายการที่ปิดแล้ว" : "ไม่มีรายการที่รอตรวจสอบ"}</p>}
      {query.data && query.data.total > items.length && (
        <p className="text-sm text-[var(--text-muted)]">
          แสดง {items.length} จาก {query.data.total} รายการ
        </p>
      )}
      <ul className="space-y-3">
        {items.map((item) => {
          const adminOnly = item.admin_only && user?.role !== "administrator";
          return (
            <li key={item.op_id} className="surface rounded-xl border p-3 text-sm" data-testid="sync-review-item">
              <div className="flex flex-wrap items-center gap-2 font-medium">
                <span>{opTypeLabel(item.op_type)}</span>
                <span>{item.equipment?.bcm_code ?? "-"}</span>
                {item.result_code && <ResultCodeBadge code={item.result_code} />}
              </div>
              <p className="mt-1">{resultCodeLabel(item.result_code)}</p>
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[var(--text-muted)]">
                <dt>หน่วยงาน</dt>
                <dd>{item.ward_name ?? "-"}</dd>
                <dt>ผู้บันทึก</dt>
                <dd>{item.operator?.full_name ?? "-"}</dd>
                <dt>เวลาที่เกิดเหตุการณ์</dt>
                <dd>{fmt(item.occurred_at)}</dd>
                <dt>อุปกรณ์</dt>
                <dd>{item.device_id ?? "-"}</dd>
              </dl>
              {showDismissed ? (
                <div className="mt-3 flex gap-2">
                  <span className="text-[var(--text-muted)]" data-testid="dismissed-meta">
                    {dismissedMetaLine(item.resolved_by?.full_name, fmt(item.resolved_at ?? null), item.dismiss_reason)}
                  </span>
                  <button
                    className="rounded-lg border px-3 py-1"
                    disabled={busy}
                    onClick={() => {
                      setReopenReason("");
                      setPending({ kind: "reopen", item });
                    }}
                  >
                    เปิดคืน
                  </button>
                </div>
              ) : (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  className={
                    item.result_code === ALREADY_RETURNED
                      ? "rounded-lg bg-status-borrowed px-3 py-1 text-white"
                      : "rounded-lg border px-3 py-1"
                  }
                  disabled={busy || adminOnly}
                  onClick={() => setPending({ kind: "dismiss", item })}
                >
                  ปิดรายการ
                </button>
                {item.result_code === ALREADY_RETURNED ? (
                  <span className="text-[var(--text-muted)]" data-testid="already-returned-hint">
                    รายการนี้รับคืนในแอปแล้ว กด "ปิดรายการ" ได้เลย
                  </span>
                ) : (
                  <button
                    className="rounded-lg bg-status-borrowed px-3 py-1 text-white"
                    disabled={busy || adminOnly}
                    onClick={() => setPending({ kind: "apply", item })}
                  >
                    บันทึกทันที
                  </button>
                )}
                {item.equipment && !adminOnly && (
                  <button
                    className="rounded-lg border px-3 py-1"
                    disabled={busy}
                    onClick={() => setTimelineFor(item.equipment?.id ?? null)}
                  >
                    ดูลำดับเหตุการณ์
                  </button>
                )}
              </div>
              )}
            </li>
          );
        })}
      </ul>

      {bulkReopenOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="ยืนยันการเปิดคืนรายการ Sheet Sync"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="surface w-full max-w-md space-y-3 rounded-xl border p-4 text-sm">
            <h2 className="font-semibold">เปิดคืนรายการ Sheet Sync ที่ปิดไว้</h2>
            <p>รายการจะกลับไปรอตรวจสอบอีกครั้ง ไม่มีการบันทึกเบิก/รับคืน</p>
            <label className="block">
              ช่วงเวลาที่ปิด
              <select
                className="mt-1 w-full rounded-lg border p-2"
                value={reopenWindow}
                onChange={(e) => setReopenWindow(e.target.value as ReopenWindow)}
              >
                {(Object.keys(REOPEN_WINDOW_LABELS) as ReopenWindow[]).map((w) => (
                  <option key={w} value={w}>
                    {REOPEN_WINDOW_LABELS[w]}
                  </option>
                ))}
              </select>
            </label>
            {reopenWindow === "all" && (
              <p role="note" className="text-status-repair">
                คำเตือน: จะเปิดคืนรายการ Sheet Sync ที่ปิดไว้ทั้งหมดทุกช่วงเวลา
              </p>
            )}
            <p data-testid="reopen-preview">
              {reopenPreview.isSuccess ? `จะเปิดคืน ${reopenPreview.data} รายการ` : "กำลังนับรายการ..."}
            </p>
            <label className="block">
              เหตุผล
              <textarea
                className="mt-1 w-full rounded-lg border p-2"
                maxLength={500}
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
              />
            </label>
            {error && (
              <p role="alert" className="text-status-repair">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button className="rounded-lg border px-3 py-1" disabled={busy} onClick={() => setBulkReopenOpen(false)}>
                ยกเลิก
              </button>
              <button
                className="rounded-lg bg-status-borrowed px-3 py-1 text-white"
                disabled={busy || !reopenReason.trim() || reopenPreview.data === 0}
                onClick={() => void submitBulkReopen()}
              >
                {busy ? "กำลังดำเนินการ..." : "ยืนยัน"}
              </button>
            </div>
          </div>
        </div>
      )}

      {bulkOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="ยืนยันการปิดรายการจาก Sheet Sync ทั้งหมด"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="surface w-full max-w-md space-y-3 rounded-xl border p-4 text-sm">
            <h2 className="font-semibold">ปิดรายการจาก Sheet Sync ทั้งหมด ({sheetCount.data ?? 0})</h2>
            <p>
              ปิดรายการค้างจาก Sheet Sync ทั้งหมดโดยไม่บันทึกเบิก/รับคืน
            </p>
            {error && (
              <p role="alert" className="text-status-repair">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button className="rounded-lg border px-3 py-1" disabled={busy} onClick={() => setBulkOpen(false)}>
                ยกเลิก
              </button>
              <button
                className="rounded-lg bg-status-borrowed px-3 py-1 text-white"
                disabled={busy}
                onClick={() => void submitBulk()}
              >
                {busy ? "กำลังดำเนินการ..." : "ยืนยัน"}
              </button>
            </div>
          </div>
        </div>
      )}

      {pending && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            pending.kind === "dismiss" ? "ยืนยันการปิดรายการ" : pending.kind === "reopen" ? "ยืนยันการเปิดคืนรายการ" : "ยืนยันการบันทึกทันที"
          }
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="surface w-full max-w-md space-y-3 rounded-xl border p-4 text-sm">
            <h2 className="font-semibold">
              {pending.kind === "dismiss" ? "ปิดรายการโดยไม่บันทึก" : pending.kind === "reopen" ? "เปิดคืนรายการ" : "บันทึกรายการทันที"}
            </h2>
            <p>
              {opTypeLabel(pending.item.op_type)} {pending.item.equipment?.bcm_code ?? ""}
            </p>
            {pending.kind === "dismiss" ? (
              <>
                <label className="block">
                  เหตุผล
                  <select
                    className="mt-1 w-full rounded-lg border p-2"
                    value={reason}
                    onChange={(e) => setReason(e.target.value as DismissReason | "")}
                  >
                    <option value="">เลือกเหตุผล</option>
                    {Object.entries(DISMISS_REASON_LABELS).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  หมายเหตุ (ไม่บังคับ)
                  <textarea
                    className="mt-1 w-full rounded-lg border p-2"
                    maxLength={500}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
              </>
            ) : pending.kind === "reopen" ? (
              <label className="block">
                เหตุผล
                <textarea
                  className="mt-1 w-full rounded-lg border p-2"
                  maxLength={500}
                  value={reopenReason}
                  onChange={(e) => setReopenReason(e.target.value)}
                />
              </label>
            ) : (
              <>
                <p>ระบบจะบันทึกรายการนี้เป็นรายการใหม่ตามข้อมูลที่ส่งมา ยืนยันหรือไม่</p>
                <p>
                  เวลาที่จะบันทึก:{" "}
                  {pending.item.result_code === "OP_TOO_OLD" ? fmt(pending.item.occurred_at) : "เวลาปัจจุบัน"}
                </p>
              </>
            )}
            {error && (
              <p role="alert" className="text-status-repair">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button className="rounded-lg border px-3 py-1" disabled={busy} onClick={close}>
                ยกเลิก
              </button>
              <button
                className="rounded-lg bg-status-borrowed px-3 py-1 text-white"
                disabled={
                  busy || (pending.kind === "dismiss" && !reason) || (pending.kind === "reopen" && !reopenReason.trim())
                }
                onClick={() => void submit()}
              >
                {busy ? "กำลังดำเนินการ..." : "ยืนยัน"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
