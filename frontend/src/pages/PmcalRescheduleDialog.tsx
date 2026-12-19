import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { ModalBackdrop, MODAL_PANEL_SCROLL_CLASS, useModalPanel } from "@/components/ModalBackdrop";
import { canReschedulePmcal, useAuth } from "@/hooks/useAuth";
import { apiErrorMessage } from "@/services/api";
import {
  addPmcalReschedule,
  cancelPmcalReschedule,
  fetchPmcalReschedules,
  RESCHEDULE_REASONS,
  reasonLabel,
  type PmcalJob,
  type RescheduleReason,
} from "@/services/pmcal";

// D52 (PM/CAL PR4): this system's own reschedule history for one job. Latest
// non-cancelled row counts; rows are cancelled, never deleted. Nothing is sent to N Smart.
const fmt = (iso: string) => new Date(iso).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" });
const fmtDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("th-TH", { dateStyle: "medium" });
const hhmm = (t: string | null) => (t ? t.slice(0, 5) : "");

export function PmcalRescheduleDialog({ job, onClose }: { job: PmcalJob; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  useModalPanel(panelRef);
  const { user } = useAuth();
  const canEdit = canReschedulePmcal(user);
  const qc = useQueryClient();
  const key = ["pmcal", "reschedules", job.id];
  const hist = useQuery({ queryKey: key, queryFn: () => fetchPmcalReschedules(job.id) });

  const [newDate, setNewDate] = useState("");
  const [newTime, setNewTime] = useState("");
  const [reason, setReason] = useState<RescheduleReason | "">("");
  const [note, setNote] = useState("");
  const needsNote = reason === "other" && !note.trim();

  const done = (rows: unknown) => {
    qc.setQueryData(key, rows);
    void qc.invalidateQueries({ queryKey: ["pmcal", "jobs"] });
  };
  const add = useMutation({
    mutationFn: () =>
      addPmcalReschedule(job.id, {
        new_date: newDate,
        new_time: newTime || undefined,
        reason: reason as RescheduleReason,
        note: note.trim() || undefined,
      }),
    onSuccess: (rows) => {
      done(rows);
      setNewDate("");
      setNewTime("");
      setReason("");
      setNote("");
    },
  });
  const cancel = useMutation({ mutationFn: (id: string) => cancelPmcalReschedule(id), onSuccess: done });
  const busy = add.isPending || cancel.isPending;

  return (
    <ModalBackdrop onClick={() => !busy && onClose()}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pmcal-resched-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`surface flex w-full max-w-md flex-col gap-3 rounded-xl border p-4 text-sm ${MODAL_PANEL_SCROLL_CLASS}`}
      >
        <h2 id="pmcal-resched-title" className="text-base font-semibold">
          เลื่อนนัด {job.kind} · {job.work_order}
        </h2>
        <p className="text-xs opacity-70">
          {job.bcm_code ?? "-"} · {job.equipment_name ?? "-"} · แผน N Smart {job.plan_date ? fmtDay(job.plan_date) : "-"}
          <br />
          บันทึกในระบบนี้เท่านั้น ไม่ได้เปลี่ยนแผนใน N Smart
        </p>

        {canEdit && (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (newDate && reason && !needsNote) add.mutate();
            }}
          >
            <div className="flex gap-2">
              <label className="flex flex-1 flex-col">
                วันที่ใหม่
                <input type="date" required value={newDate} onChange={(e) => setNewDate(e.target.value)} />
              </label>
              <label className="flex flex-col">
                เวลา (ไม่บังคับ)
                <input type="time" value={newTime} onChange={(e) => setNewTime(e.target.value)} />
              </label>
            </div>
            <label className="flex flex-col">
              เหตุผล
              <select required value={reason} onChange={(e) => setReason(e.target.value as RescheduleReason | "")}>
                <option value="">เลือกเหตุผล</option>
                {RESCHEDULE_REASONS.map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col">
              หมายเหตุ{reason === "other" ? " (จำเป็น)" : ""}
              <textarea maxLength={500} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            {add.isError && <p className="text-red-600">{apiErrorMessage(add.error)}</p>}
            <button type="submit" className="rounded-lg border px-3 py-2 font-semibold" disabled={busy || !newDate || !reason || needsNote}>
              {add.isPending ? "กำลังบันทึก..." : "บันทึกการเลื่อน"}
            </button>
          </form>
        )}

        <section aria-label="ประวัติการเลื่อน" className="flex flex-col gap-2">
          <h3 className="font-semibold">ประวัติ</h3>
          {hist.isLoading && <p className="opacity-70">กำลังโหลด...</p>}
          {hist.isError && <p className="text-red-600">{apiErrorMessage(hist.error)}</p>}
          {hist.data?.length === 0 && <p className="opacity-70">ยังไม่เคยเลื่อน</p>}
          {cancel.isError && <p className="text-red-600">{apiErrorMessage(cancel.error)}</p>}
          <ul className="flex flex-col gap-2">
            {hist.data?.map((r) => (
              <li key={r.id} data-testid="resched-row" className={`rounded-lg border p-2 ${r.cancelled_at ? "opacity-60" : ""}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className={r.cancelled_at ? "line-through" : "font-semibold"}>
                    {fmtDay(r.new_date)} {hhmm(r.new_time)}
                  </span>
                  {r.current && <span className="rounded bg-blue-600 px-1.5 text-xs text-white">ใช้อยู่</span>}
                  {r.cancelled_at && <span className="text-xs">ยกเลิกแล้ว</span>}
                </div>
                <div>{reasonLabel(r.reason)}{r.note ? ` · ${r.note}` : ""}</div>
                <div className="text-xs opacity-70">
                  {r.created_by_name ?? "-"} · {fmt(r.created_at)}
                  {r.cancelled_at && ` · ยกเลิกโดย ${r.cancelled_by_name ?? "-"} ${fmt(r.cancelled_at)}`}
                </div>
                {canEdit && !r.cancelled_at && (
                  <button type="button" className="mt-1 underline" disabled={busy} onClick={() => cancel.mutate(r.id)}>
                    ยกเลิกการเลื่อนนี้
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>

        <button type="button" className="rounded-lg border px-3 py-2" disabled={busy} onClick={onClose}>
          ปิด
        </button>
      </div>
    </ModalBackdrop>
  );
}
