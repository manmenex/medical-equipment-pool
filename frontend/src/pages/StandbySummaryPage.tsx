import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LineLayoutEditor } from "@/components/standby/LineLayoutEditor";
import { ListSkeleton } from "@/components/Skeleton";
import { UpdatingHint } from "@/components/UpdatingHint";
import { Fragment, memo, useCallback, useEffect, useMemo, useState } from "react";

import { canDispatchOrReceiveEquipment, useAuth } from "@/hooks/useAuth";
import { apiErrorMessage } from "@/services/api";
import { DEFAULT_GRACE_MINUTES, downloadDailySummary } from "@/services/dailyReport";
import {
  fetchStandbyLineWards,
  fetchStandbySummary,
  fetchStandbyText,
  saveStandbyBaseline,
  saveStandbyLineWards,
  saveStandbyOverride,
  type StandbyCutoff,
  type StandbyField,
  type StandbySummary,
} from "@/services/standbySummary";
import { currentBusinessDate } from "@/utils/shift";

// Roadmap PR34 (Owner Governance 2026-11-26 D16): "สรุป Stand By". Night
// summary = 08:00, Day summary = 20:00 on the chosen date. Every number is
// editable by pool staff; the system value stays visible (and restorable)
// whenever it was edited. Only counts are shown: no HN, no patient data.

const MAX_VALUE = 9999;
const LINE_ADMIN_ONLY = "เฉพาะเจ้าหน้าที่ศูนย์เครื่องมือแพทย์/ผู้ดูแลระบบเท่านั้นที่เปลี่ยนได้";
// Summaries are only edited from this page (mutations update the cache), so a
// short staleTime avoids refetching on every remount / window focus.
const STALE_MS = 30_000;

interface EditableNumberProps {
  field: StandbyField;
  label?: string;
  disabled: boolean;
  /** Mobile list row: 72px x 44px input, hint/reset rendered inside the row. */
  compact?: boolean;
  /** Desktop table cell: 64px right-aligned input, ~32px tall. */
  dense?: boolean;
  onSave: (key: string, value: number | null) => void;
}

/** Number input that saves on blur/Enter, with a system-value hint + reset when edited. */
export const EditableNumber = memo(function EditableNumber({
  field,
  label,
  disabled,
  compact = false,
  dense = false,
  onSave,
}: EditableNumberProps) {
  const shown = field.effective_value === null ? "" : String(field.effective_value);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const name = label ?? field.label;

  const commit = () => {
    if (draft === shown) return;
    if (draft.trim() === "") {
      setDraft(shown);
      return;
    }
    const n = Number(draft);
    if (!Number.isInteger(n) || n < 0 || n > MAX_VALUE) {
      setDraft(shown);
      return;
    }
    onSave(field.key, n);
  };

  const edited = field.override_value !== null;
  if (compact) {
    return (
      <span className="flex min-w-0 flex-col items-end gap-1">
        <span className="flex items-center gap-2">
          {edited && (
            <span className="flex items-center gap-1 text-xs text-amber-600" data-testid={`m-edited-${field.key}`}>
              <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-amber-500" />
              แก้แล้ว
            </span>
          )}
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_VALUE}
            step={1}
            aria-label={name}
            value={draft}
            placeholder="-"
            disabled={disabled}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
            }}
            className={`h-11 w-[72px] shrink-0 rounded-lg border bg-transparent px-2 text-right text-base ${
              edited ? "border-amber-500" : "border-[var(--border)]"
            }`}
          />
        </span>
        {edited && (
          <span className="flex max-w-full flex-wrap items-center justify-end gap-2 text-xs text-[var(--text-muted)]">
            <span data-testid={`m-hint-${field.key}`}>ระบบ: {field.system_value ?? "-"}</span>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSave(field.key, null)}
              aria-label={`คืนค่าระบบ ${name}`}
              className="min-h-[32px] rounded-md border border-[var(--border)] px-2 text-xs disabled:opacity-60"
            >
              คืนค่าระบบ
            </button>
          </span>
        )}
      </span>
    );
  }
  return (
    <span className={`inline-flex flex-wrap items-center gap-2 ${dense ? "justify-end" : ""}`}>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={MAX_VALUE}
        step={1}
        aria-label={name}
        value={draft}
        placeholder="-"
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
        className={`rounded-lg border bg-transparent px-2 py-1 text-sm ${
          dense ? "h-7 w-16 text-right" : "min-h-[44px] w-20 md:min-h-0"
        } ${
          edited ? "border-amber-500" : "border-[var(--border)]"
        }`}
      />
      {edited && !dense && <SystemHint field={field} name={name} disabled={disabled} onSave={onSave} />}
    </span>
  );
});

/**
 * "ระบบ: N" + "คืนค่าระบบ" for an edited number. In the desktop table it lives in its own column
 * after the LINE checkbox so the count inputs stay in one aligned column (Owner 2026-12-06, D40).
 */
export function SystemHint({
  field,
  name,
  disabled,
  onSave,
}: {
  field: StandbyField;
  name?: string;
  disabled: boolean;
  onSave: (key: string, value: number | null) => void;
}) {
  if (field.override_value === null) return null;
  const label = name ?? field.label;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="text-xs text-[var(--text-muted)]" data-testid={`hint-${field.key}`}>
        ระบบ: {field.system_value ?? "-"}
      </span>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onSave(field.key, null)}
        aria-label={`คืนค่าระบบ ${label}`}
        className="rounded-md border border-[var(--border)] px-2 py-0.5 text-xs disabled:opacity-60"
      >
        คืนค่าระบบ
      </button>
    </span>
  );
}

function groupWards(wards: StandbyField[]) {
  const groups: { id: string; title: string; wards: StandbyField[] }[] = [];
  for (const w of wards) {
    const title = [w.mode, w.treatment].filter(Boolean).join(" · ") || "อื่น ๆ";
    const last = groups[groups.length - 1];
    if (last && last.title === title) last.wards.push(w);
    else groups.push({ id: `${groups.length}:${title}`, title, wards: [w] });
  }
  return groups;
}

function BaselineDialog({ summary, onClose }: { summary: StandbySummary; onClose: () => void }) {
  const queryClient = useQueryClient();
  const base = summary.infusion.baseline;
  const [chargers, setChargers] = useState(base.chargers === null ? "" : String(base.chargers));
  const [clamps, setClamps] = useState(base.clamps === null ? "" : String(base.clamps));
  const valid = (v: string) => v.trim() !== "" && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= MAX_VALUE;
  const save = useMutation({
    mutationFn: () => saveStandbyBaseline(Number(chargers), Number(clamps)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["standby-summary"] });
      await queryClient.invalidateQueries({ queryKey: ["standby-text"] });
      onClose();
    },
  });
  const inputCls = "w-full min-w-0 rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm";
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="baseline-title" className="surface rounded-xl border p-4">
      <h3 id="baseline-title" className="mb-1 text-sm font-medium">
        ตั้งค่าเริ่มต้น สายชาร์จ / Clamp
      </h3>
      <p className="mb-3 text-xs text-[var(--text-muted)]">
        กรอกจำนวนที่คลังตอนนี้
        {base.set_at ? ` (ตั้งไว้ล่าสุด ${new Date(base.set_at).toLocaleString("th-TH")})` : ""}
      </p>
      <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
        <label className="flex min-w-0 flex-col gap-1 text-xs sm:w-28">
          สายชาร์จที่คลัง
          <input type="number" min={0} value={chargers} onChange={(e) => setChargers(e.target.value)} className={inputCls} />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs sm:w-28">
          Clamp ที่คลัง
          <input type="number" min={0} value={clamps} onChange={(e) => setClamps(e.target.value)} className={inputCls} />
        </label>
        <button
          type="button"
          disabled={!valid(chargers) || !valid(clamps) || save.isPending}
          onClick={() => save.mutate()}
          className="min-h-[44px] rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium disabled:opacity-50"
        >
          บันทึกค่าเริ่มต้น
        </button>
        <button type="button" onClick={onClose} className="min-h-[44px] rounded-lg px-3 py-2 text-sm">
          ยกเลิก
        </button>
      </div>
      {save.isError && (
        <p role="alert" className="mt-2 text-xs text-red-600">
          {apiErrorMessage(save.error)}
        </p>
      )}
    </div>
  );
}

export function StandbySummaryPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const allowed = canDispatchOrReceiveEquipment(user);
  const [date, setDate] = useState(() => currentBusinessDate(new Date()));
  const [cutoff, setCutoff] = useState<StandbyCutoff>("night");
  const [showBaseline, setShowBaseline] = useState(false);
  const [showLayout, setShowLayout] = useState(false);
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const summaryKey = ["standby-summary", date, cutoff] as const;
  const summary = useQuery({
    queryKey: summaryKey,
    queryFn: () => fetchStandbySummary(date, cutoff),
    enabled: allowed && Boolean(date),
    staleTime: STALE_MS,
    placeholderData: keepPreviousData,
  });
  const text = useQuery({
    queryKey: ["standby-text", date, cutoff],
    queryFn: () => fetchStandbyText(date, cutoff),
    enabled: allowed && Boolean(date),
    staleTime: STALE_MS,
  });

  const edit = useMutation({
    mutationFn: ({ key, value }: { key: string; value: number | null }) =>
      saveStandbyOverride(date, cutoff, key, value),
    onSuccess: (updated) => {
      queryClient.setQueryData(summaryKey, updated);
      void queryClient.invalidateQueries({ queryKey: ["standby-text", date, cutoff] });
    },
  });
  const canEditLine = canDispatchOrReceiveEquipment(user);
  // D40: Night and Day keep their own LINE ward selection; the page shows the chosen cut-off's.
  const lineWards = useQuery({
    queryKey: ["standby-line-wards", cutoff],
    queryFn: () => fetchStandbyLineWards(cutoff),
    enabled: allowed,
    staleTime: STALE_MS,
  });
  const excluded = useMemo(() => new Set(lineWards.data ?? []), [lineWards.data]);
  const saveLine = useMutation({
    mutationFn: ({ cutoff: c, ids }: { cutoff: StandbyCutoff; ids: string[] }) => saveStandbyLineWards(c, ids),
    onSuccess: (ids, { cutoff: c }) => {
      queryClient.setQueryData(["standby-line-wards", c], ids);
      void queryClient.invalidateQueries({ queryKey: ["standby-text"] });
    },
  });
  const { mutate: mutateEdit } = edit;
  const onSave = useCallback((key: string, value: number | null) => mutateEdit({ key, value }), [mutateEdit]);

  const copy = async () => {
    if (text.data === undefined) return;
    try {
      await navigator.clipboard.writeText(text.data);
      setCopied("ok");
    } catch {
      setCopied("fail");
    }
  };

  const download = async () => {
    setBusy(true);
    setDownloadError(null);
    try {
      await downloadDailySummary(date, DEFAULT_GRACE_MINUTES, cutoff);
    } catch {
      setDownloadError("ดาวน์โหลดไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setBusy(false);
    }
  };

  const data = summary.data;
  const wardGroups = useMemo(() => groupWards(data?.infusion.wards ?? []), [data?.infusion.wards]);

  if (!allowed) {
    return (
      <section className="p-4">
        <h1 className="text-lg font-semibold">สรุป Stand By</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">สำหรับเจ้าหน้าที่ศูนย์เครื่องมือเท่านั้น</p>
      </section>
    );
  }

  const disabled = edit.isPending;
  const toggleCls = (active: boolean) =>
    `min-h-[44px] rounded-lg border px-2 py-2 text-sm font-medium sm:px-3 ${
      active ? "border-status-borrowed bg-status-borrowed/15 text-status-borrowed" : "border-[var(--border)]"
    }`;
  const cell = "px-2 py-0.5 text-sm";

  return (
    <section className="flex min-w-0 flex-col gap-4 sm:p-4" aria-labelledby="standby-title">
      <h1 id="standby-title" className="text-lg font-semibold">
        สรุป Stand By
      </h1>
      {/* D43: edited counts are the signed-in user's own, per shift, kept across dates. */}
      <p className="text-xs text-[var(--text-muted)]" data-testid="standby-edits-note">
        ตัวเลขที่แก้ไขบันทึกเฉพาะบัญชีของคุณ แยกตามกะ (กลางคืน/กลางวัน) และคงอยู่ข้ามวันจนกว่าคุณจะแก้ไขใหม่หรือรีเซ็ตเอง
      </p>

      <div
        data-testid="standby-layout"
        className="flex min-w-0 flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,11fr)_minmax(0,9fr)] lg:items-start"
      >
      <div data-testid="standby-settings" className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <label className="flex min-w-0 flex-col gap-1 text-xs">
          วันที่
          <input
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setCopied(null);
            }}
            className="min-h-[44px] w-full min-w-0 rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm"
          />
        </label>
        <div role="group" aria-label="รอบสรุป" className="grid grid-cols-2 gap-2 sm:flex">
          <button
            type="button"
            aria-pressed={cutoff === "night"}
            className={toggleCls(cutoff === "night")}
            onClick={() => {
              setCutoff("night");
              setCopied(null);
            }}
          >
            สรุปกะ Night (08:00)
          </button>
          <button
            type="button"
            aria-pressed={cutoff === "day"}
            className={toggleCls(cutoff === "day")}
            onClick={() => {
              setCutoff("day");
              setCopied(null);
            }}
          >
            สรุปกะ Day (20:00)
          </button>
        </div>
      </div>

      {summary.isLoading && <ListSkeleton rows={4} rowClassName="h-12" />}
      <UpdatingHint active={summary.isFetching && !summary.isLoading} />
      {summary.isError && (
        <p role="alert" className="text-sm text-red-600">
          โหลดสรุปไม่สำเร็จ {apiErrorMessage(summary.error)}
        </p>
      )}
      {saveLine.isError && (
        <p role="alert" className="text-sm text-red-600">
          บันทึกการเลือกแผนกไม่สำเร็จ {apiErrorMessage(saveLine.error)}
        </p>
      )}
      {edit.isError && (
        <p role="alert" className="text-sm text-red-600">
          บันทึกไม่สำเร็จ {apiErrorMessage(edit.error)}
        </p>
      )}

      {data && (
        <>
          <section className="surface min-w-0 rounded-xl border p-3 sm:p-4" aria-labelledby="infusion-title">
            <h2 id="infusion-title" className="mb-1 text-sm font-medium">
              Infusion pump standby
            </h2>
            <p className="mb-3 text-xs text-[var(--text-muted)]">
              เครื่องที่ส่งแล้วและยังไม่มี HN แยกตาม Ward
            </p>
            <div className="hidden md:block">
            <table className="w-max max-w-full text-left" data-testid="standby-table">
              <thead>
                <tr className="text-xs text-[var(--text-muted)]">
                  <th className={cell}>แผนก</th>
                  <th className={`${cell} text-right`}>จำนวน (เครื่อง)</th>
                  <th className={`${cell} text-center`}>
                    <span className="block" data-testid="standby-line-shift">
                      LINE ({cutoff === "night" ? "Night" : "Day"})
                    </span>
                    <span className="flex items-center justify-center gap-1 whitespace-nowrap font-normal">
                      <button
                        type="button"
                        disabled={!canEditLine || saveLine.isPending}
                        title={canEditLine ? undefined : LINE_ADMIN_ONLY}
                        onClick={() => saveLine.mutate({ cutoff, ids: [] })}
                        className="underline disabled:no-underline disabled:opacity-50"
                      >
                        เลือกทั้งหมด
                      </button>
                      /
                      <button
                        type="button"
                        disabled={!canEditLine || saveLine.isPending}
                        title={canEditLine ? undefined : LINE_ADMIN_ONLY}
                        onClick={() => saveLine.mutate({ cutoff, ids: data.infusion.wards.map((w) => w.key) })}
                        className="underline disabled:no-underline disabled:opacity-50"
                      >
                        ล้าง
                      </button>
                    </span>
                  </th>
                  <th className={`${cell} text-left`} aria-label="ค่าระบบ" />
                </tr>
              </thead>
              <tbody>
                {data.infusion.wards.length === 0 && (
                  <tr>
                    <td className={cell} colSpan={4}>
                      ไม่มีเครื่อง Stand By ที่หอผู้ป่วย
                    </td>
                  </tr>
                )}
                {wardGroups.map((g) => (
                  <Fragment key={g.id}>
                    <tr data-testid="standby-group-row">
                      <th
                        colSpan={4}
                        scope="colgroup"
                        className="border-t border-[var(--border)] px-2 pb-0.5 pt-2 text-left text-xs font-semibold text-[var(--text-muted)]"
                      >
                        {g.title}
                      </th>
                    </tr>
                    {g.wards.map((w) => (
                      <tr key={w.key} className="h-8">
                        <th scope="row" className={`${cell} break-words font-normal`}>
                          {w.label}
                        </th>
                        <td className={`${cell} text-right`}>
                          <EditableNumber field={w} label={`Stand By ${w.label}`} disabled={disabled} onSave={onSave} dense />
                        </td>
                        <td className={`${cell} text-center`}>
                          <input
                            type="checkbox"
                            aria-label={`แสดง ${w.label} ในข้อความ LINE`}
                            checked={!excluded.has(w.key)}
                            disabled={!canEditLine || saveLine.isPending}
                            title={canEditLine ? undefined : LINE_ADMIN_ONLY}
                            onChange={(e) =>
                              saveLine.mutate({
                                cutoff,
                                ids: e.target.checked ? [...excluded].filter((k) => k !== w.key) : [...excluded, w.key],
                              })
                            }
                            className="h-4 w-4"
                          />
                        </td>
                        <td className={`${cell} whitespace-nowrap text-left`}>
                          <SystemHint field={w} name={`Stand By ${w.label}`} disabled={disabled} onSave={onSave} />
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
            </div>

            <div className="md:hidden" data-testid="standby-mobile-list">
              {data.infusion.wards.length === 0 && <p className="py-2 text-sm">ไม่มีเครื่อง Stand By ที่หอผู้ป่วย</p>}
              {wardGroups.map((g) => (
                <div key={g.id} role="group" aria-label={g.title} className="mb-3 last:mb-0">
                  <h3 className="sticky top-0 z-10 rounded-md bg-[var(--surface,var(--bg))] px-2 py-1.5 text-xs font-semibold text-[var(--text-muted)] ring-1 ring-[var(--border)]">
                    {g.title}
                  </h3>
                  <ul>
                    {g.wards.map((w) => (
                      <li
                        key={w.key}
                        className="flex min-h-[52px] items-center justify-between gap-3 border-b border-[var(--border)] px-2 py-1 last:border-b-0 odd:bg-black/[0.03] dark:odd:bg-white/[0.04]"
                      >
                        <span className="min-w-0 break-words text-sm">{w.label}</span>
                        <EditableNumber field={w} label={`Stand By ${w.label}`} disabled={disabled} compact onSave={onSave} />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            <h3 className="mb-2 mt-4 text-sm font-medium">BME (คลัง)</h3>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:flex sm:flex-wrap sm:gap-x-6">
              {[
                [data.infusion.bme_devices, "เครื่องใหม่ (เครื่อง)"],
                [data.infusion.chargers, "สายชาร์จ"],
                [data.infusion.clamps, "Clamp"],
                [data.infusion.ready, "พร้อมใช้งาน (เครื่อง)"],
              ].map(([f, caption]) => (
                <label key={(f as StandbyField).key} className="flex min-w-0 flex-col gap-1 text-xs">
                  {caption as string}
                  <EditableNumber field={f as StandbyField} label={caption as string} disabled={disabled} onSave={onSave} />
                </label>
              ))}
            </div>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
              <button
                type="button"
                onClick={() => setShowBaseline(true)}
                className="min-h-[44px] rounded-lg border border-[var(--border)] px-3 py-2 text-sm"
              >
                ตั้งค่าเริ่มต้น สายชาร์จ/Clamp
              </button>
              {data.infusion.baseline.set_at === null && (
                <span className="text-xs text-amber-500">ยังไม่ได้ตั้งค่าเริ่มต้น</span>
              )}
            </div>
            {showBaseline && <BaselineDialog summary={data} onClose={() => setShowBaseline(false)} />}
          </section>

          <section className="surface min-w-0 rounded-xl border p-3 sm:p-4" aria-labelledby="pneumatic-title">
            <h2 id="pneumatic-title" className="mb-3 text-sm font-medium">
              Pneumatic PUMP
            </h2>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:flex sm:flex-wrap sm:gap-x-6">
              <label className="flex min-w-0 flex-col gap-1 text-xs">
                เครื่องที่ใช้งานอยู่
                <EditableNumber field={data.pneumatic.in_use} disabled={disabled} onSave={onSave} />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-xs">
                รับคืนเครื่องวันนี้
                <EditableNumber field={data.pneumatic.returned} disabled={disabled} onSave={onSave} />
              </label>
            </div>
            {data.nsmart && (
              <p className="mt-2 text-xs text-[var(--text-muted)]" data-testid="nsmart-source">
                {data.nsmart.used && data.nsmart.reported_at
                  ? `ตัวเลขจาก N Smart เวลา ${new Date(data.nsmart.reported_at).toLocaleTimeString("th-TH", {
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: false,
                      timeZone: "Asia/Bangkok",
                    })}`
                  : "ตัวเลขจากระบบเอง (ไม่มีข้อมูล N Smart ที่ใหม่กว่า 1 ชม.)"}
                {data.loans && data.loans.length > 0 && (
                  <>
                    {" · "}
                    {data.loans.map((l) => `${l.type} ${l.value ?? "-"}`).join(" · ")}
                  </>
                )}
              </p>
            )}
          </section>

          <ul className="list-disc break-words pl-5 text-xs text-[var(--text-muted)]">
            {data.approximations.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </>
      )}

      </div>

      <section
        data-testid="standby-line-panel"
        className="surface min-w-0 rounded-xl border p-3 sm:p-4 lg:sticky lg:top-0 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto"
        aria-labelledby="text-title"
      >
        <h2 id="text-title" className="mb-2 text-sm font-medium">
          ข้อความ LINE
        </h2>
        {showLayout && (
          <LineLayoutEditor
            key={cutoff}
            date={date}
            cutoff={cutoff}
            wards={data?.infusion.wards ?? []}
            onClose={() => setShowLayout(false)}
          />
        )}
        <pre
          data-testid="standby-text"
          className="mb-3 whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] p-3 text-sm"
        >
          {text.data ?? (text.isLoading ? "กำลังโหลด..." : "")}
        </pre>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
          <button
            type="button"
            onClick={() => void copy()}
            disabled={text.data === undefined}
            className="min-h-[44px] w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium disabled:opacity-50 sm:w-auto"
          >
            คัดลอกข้อความ
          </button>
          <button
            type="button"
            onClick={() => setShowLayout((v) => !v)}
            className="min-h-[44px] w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium sm:w-auto"
          >
            ปรับรูปแบบ
          </button>
          <button
            type="button"
            onClick={() => void download()}
            disabled={busy || !date}
            className="min-h-[44px] w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium disabled:opacity-50 sm:w-auto"
          >
            ดาวน์โหลด Excel
          </button>
          {copied === "ok" && <span role="status" className="text-xs">คัดลอกแล้ว</span>}
          {copied === "fail" && (
            <span role="alert" className="text-xs text-red-600">
              คัดลอกไม่สำเร็จ กรุณาคัดลอกเอง
            </span>
          )}
        </div>
        <p className="mt-2 text-xs">ตัวเลขที่แก้มีผลทั้งข้อความ LINE และ Excel (Excel มีชีต “ข้อความ LINE” และคอลัมน์ “ค่าระบบ” เก็บค่าที่ระบบคำนวณ)</p>
        {downloadError && (
          <p role="alert" className="mt-2 text-xs text-red-600">
            {downloadError}
          </p>
        )}
      </section>
      </div>
    </section>
  );
}
