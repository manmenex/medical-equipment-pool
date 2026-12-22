import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ModalBackdrop } from "@/components/ModalBackdrop";
import { canRunSystemUpdate, useAuth } from "@/hooks/useAuth";
import { fetchSystemUpdate, requestSystemUpdate, type UpdateState } from "@/services/systemUpdate";

const short = (v: string | null | undefined) => (v && /^[0-9a-f]{40}$/i.test(v) ? v.slice(0, 7) : v || "-");

const STATE_TEXT: Record<UpdateState, string> = {
  idle: "ไม่มีการอัพเดท",
  queued: "รอคิวอัพเดท…",
  running: "กำลังอัพเดท…",
  succeeded: "อัพเดทสำเร็จ",
  failed: "อัพเดทไม่สำเร็จ",
};

/** D45: admin-only "อัพเดทระบบ". The app restarts during an update, so failing polls are expected. */
function SystemUpdateInner() {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");
  const q = useQuery({
    queryKey: ["system-update"],
    queryFn: fetchSystemUpdate,
    retry: false,
    // A failed poll keeps the last data (queued/running), so polling carries on through the restart.
    refetchInterval: (query) => {
      const s = query.state.data?.status.state;
      // Idle: the host agent looks for a new version every minute, so show it without a reload.
      return s === "queued" || s === "running" ? 3000 : 30_000;
    },
  });
  const m = useMutation({
    mutationFn: (sha: string) => requestSystemUpdate(sha),
    onSuccess: (data) => qc.setQueryData(["system-update"], data),
  });

  const data = q.data;
  const state = data?.status.state ?? "idle";
  const active = state === "queued" || state === "running";
  const availableSha = data?.available?.sha ?? null;
  const upToDate = !!availableSha && availableSha === data?.running_version;
  const canPress = !!data && !!availableSha && !upToDate && !active && !m.isPending;
  const restarting = q.isError && active;

  return (
    <section
      className="mb-24 flex flex-col gap-2 rounded-xl border-2 border-dashed border-red-500/60 bg-red-500/5 p-4"
      aria-label="อัพเดทระบบ"
    >
      <h2 className="text-sm font-semibold text-red-600">⚠ อัพเดทระบบ (ผู้ดูแลระบบ)</h2>
      {q.isLoading && <div className="text-sm text-[var(--text-muted)]">กำลังโหลด...</div>}
      {q.isError && !restarting && (
        <div role="alert" className="text-sm text-status-repair">
          โหลดสถานะการอัพเดทไม่สำเร็จ (ยังไม่ได้ติดตั้งตัวช่วยอัพเดทบนเครื่องโฮสต์?)
        </div>
      )}
      {restarting && (
        <div role="status" className="text-sm text-amber-500">
          กำลังอัพเดท… ระบบกำลังรีสตาร์ต อาจใช้เวลาประมาณ 1 นาที
        </div>
      )}
      {data && (
        <>
          <div className="flex justify-between text-sm">
            <span className="text-[var(--text-muted)]">เวอร์ชันที่ใช้อยู่</span>
            <span className="font-mono" data-testid="running-version">
              {short(data.running_version)}
            </span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-[var(--text-muted)]">เวอร์ชันล่าสุดที่พร้อมอัพเดท</span>
            <span className="font-mono" data-testid="available-version">
              {availableSha ? short(availableSha) : "ยังไม่พบ"}
            </span>
          </div>
          <div role="status" className="text-sm" data-testid="update-state">
            {STATE_TEXT[state]}
            {state === "failed" && data.status.message ? ` — ${data.status.message}` : ""}
          </div>
          <button
            type="button"
            className="min-h-[44px] self-start rounded-lg border-2 border-red-600 px-3 py-2 text-sm font-semibold text-red-600 disabled:border-[var(--border)] disabled:text-[var(--text-muted)] disabled:opacity-50"
            disabled={!canPress}
            onClick={() => {
              setTyped("");
              setConfirm(true);
            }}
          >
            {canPress && availableSha ? `อัพเดทเป็น ${short(availableSha)}` : upToDate ? "เป็นเวอร์ชันล่าสุดแล้ว" : "อัพเดท"}
          </button>
          {m.isError && (
            <div role="alert" className="text-sm text-status-repair">
              ส่งคำขออัพเดทไม่สำเร็จ
            </div>
          )}
          {data.log.length > 0 && (
            <pre
              aria-label="บันทึกการอัพเดท"
              className="max-h-48 overflow-auto rounded-lg border p-2 text-xs"
              data-testid="update-log"
            >
              {data.log.join("\n")}
            </pre>
          )}
        </>
      )}
      {confirm && availableSha && (
        <ModalBackdrop role="dialog" aria-modal="true" aria-label="ยืนยันการอัพเดทระบบ">
          <div className="surface flex max-w-sm flex-col gap-3 rounded-xl border p-4 text-sm">
            <p>
              อัพเดทระบบเป็นเวอร์ชัน <span className="font-mono">{short(availableSha)}</span> ใช่หรือไม่?
              การกดยืนยันถือเป็นการอนุมัติให้ใช้งานเวอร์ชันนี้จริง
            </p>
            <p>แอปจะรีสตาร์ตและใช้งานไม่ได้ประมาณ 1 นาที</p>
            <p className="text-amber-500">
              ไม่ควรอัพเดทช่วงเปลี่ยนกะ (ประมาณ 08:00 และ 20:00) ควรอัพเดทเมื่อไม่มีการเบิก-คืนเครื่อง
            </p>
            <label className="flex flex-col gap-1">
              พิมพ์ <span className="font-mono font-semibold">{short(availableSha)}</span> เพื่อยืนยัน
              <input
                aria-label="พิมพ์รหัสเวอร์ชันเพื่อยืนยัน"
                className="rounded-lg border bg-transparent px-2 py-1 font-mono"
                autoComplete="off"
                value={typed}
                onChange={(e) => setTyped(e.target.value.trim().toLowerCase())}
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" className="min-h-[44px] rounded-lg border px-3" onClick={() => setConfirm(false)}>
                ยกเลิก
              </button>
              <button
                type="button"
                className="min-h-[44px] rounded-lg bg-red-600 px-3 font-semibold text-white disabled:opacity-40"
                disabled={typed !== short(availableSha)}
                onClick={() => {
                  setConfirm(false);
                  m.mutate(availableSha);
                }}
              >
                ยืนยันอัพเดท
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}
    </section>
  );
}

// Hidden behind a small link at the bottom of Settings so it is not pressed by accident.
export function SystemUpdateCard() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  if (!canRunSystemUpdate(user)) return null;
  if (!open) {
    return (
      <button type="button" className="mb-24 min-h-[44px] self-end px-2 text-xs text-[var(--text-muted)] underline" onClick={() => setOpen(true)}>
        ตัวเลือกผู้ดูแลระบบ
      </button>
    );
  }
  return <SystemUpdateInner />;
}
