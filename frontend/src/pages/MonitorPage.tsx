import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ListSkeleton } from "@/components/Skeleton";
import { UpdatingHint } from "@/components/UpdatingHint";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";

import {
  CuffsOutstandingPanel,
  cuffSummary,
} from "@/components/CuffsOutstandingPanel";
import { AddHnAction } from "@/components/entry/AddHnAction";
import { HnReveal } from "@/components/entry/HnField";
import { SourceBadge } from "@/components/SourceBadge";
import { EditJobChecksModal, isCheckEditable } from "@/components/EditJobChecksModal";
import { MonitorJobDialog } from "@/components/MonitorJobDialog";
import { KeyingBadge, useKeyingStatus } from "@/components/KeyingBadge";
import { TransactionCorrectionMenu, type CorrectionMode } from "@/components/TransactionCorrectionMenu";
import { invalidateOperationalData } from "@/lib/invalidateOperationalData";
import { getTransaction } from "@/services/borrow";
import type { CorrectionOut } from "@/types";
import { useDebounce } from "@/hooks/useDebounce";
import { CheckGlyphs } from "@/components/entry/ItemEditPanel";
import { totalCuffs } from "@/services/checks";
import {
  customRangeError,
  loadChoice,
  MAX_RANGE_DAYS,
  PRESETS,
  resolveRange,
  saveChoice,
  type MonitorRangeChoice,
} from "@/lib/monitorRange";
import { listCategories, listWards } from "@/services/masterData";
import {
  fetchMonitorEvents,
  type MonitorCorrectionLink,
  type MonitorEvent,
  type MonitorKind,
} from "@/services/monitor";

// Roadmap PR32 (D9/D13) base: read-only dispatch/receipt Monitor.
// Roadmap PR27/PR28: shows the ward contact name (D7) and outstanding cuffs (D11).
export const MONITOR_REFRESH_MS = 30_000;

interface Submission {
  key: string;
  ward: string;
  operator: string;
  contact: string | null;
  cuffsOutstanding: boolean;
  time: string;
  events: MonitorEvent[];
}

interface Group {
  key: string;
  date: string;
  shift: "day" | "night";
  submissions: Submission[];
  equipmentCount: number;
}

/** Current business date (Bangkok, shift-start anchored: 08:00 cut) and the previous one. */
export function defaultRange(now: Date = new Date()): {
  from: string;
  to: string;
} {
  return resolveRange({ preset: "2d", from: "", to: "" }, now)!;
}

function hhmm(iso: string): string {
  return new Date(iso).toLocaleTimeString("th-TH", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Bangkok",
  });
}

function hhmmss(d: Date): string {
  return d.toLocaleTimeString("en-GB", {
    hour12: false,
    timeZone: "Asia/Bangkok",
  });
}

/** Mimics paper slips: same kind + ward + operator + minute = one submission. */
export function groupEvents(events: MonitorEvent[]): Group[] {
  const groups = new Map<string, Group>();
  const subs = new Map<string, Submission>();
  for (const e of events) {
    const gKey = `${e.business_date}|${e.shift}`;
    let g = groups.get(gKey);
    if (!g) {
      g = {
        key: gKey,
        date: e.business_date,
        shift: e.shift,
        submissions: [],
        equipmentCount: 0,
      };
      groups.set(gKey, g);
    }
    const minute = e.event_at.slice(0, 16);
    const sKey = `${gKey}|${e.kind}|${e.ward.id ?? ""}|${e.keyer_label?.trim() || e.operator.id || e.operator.full_name || ""}|${minute}`;
    let s = subs.get(sKey);
    if (!s) {
      s = {
        key: sKey,
        ward: e.ward.name ?? "-",
        operator: e.keyer_label?.trim() || e.operator.full_name || "-",
        contact: e.ward_contact_name?.trim() || null,
        cuffsOutstanding: false,
        time: hhmm(e.event_at),
        events: [],
      };
      subs.set(sKey, s);
      g.submissions.push(s);
    }
    s.events.push(e);
    if (
      e.cuffs_outstanding &&
      Object.values(e.cuffs_outstanding).some((n) => n > 0)
    )
      s.cuffsOutstanding = true;
    if (!e.voided) g.equipmentCount += 1;
  }
  return [...groups.values()];
}

/** Accessory check results for one device row ("-" when none recorded,
 *  e.g. rows synced from the legacy sheet). */
export function ChecksSummary({ e }: { e: MonitorEvent }) {
  const c = e.checks;
  if (!c) {
    return <span className="text-xs text-[var(--text-muted)]" aria-label="ไม่มีผลการตรวจ">-</span>;
  }
  return (
    <span
      className="inline-flex flex-wrap items-center gap-x-1 text-xs"
      data-testid={c.kind === "cryo_cuff" ? "checks-cryo" : "checks-standard"}
    >
      <CheckGlyphs checks={c} />
      {c.kind === "cryo_cuff" && totalCuffs(c.cuffs) > 0 && <span>Cuff {cuffSummary(c.cuffs)}</span>}
    </span>
  );
}

/** Where the page should go after a correction: the resulting transaction, on
 *  the tab it lives in (switch action flips the side; change device keeps it). */
export function correctionFocus(
  mode: CorrectionMode,
  currentKind: MonitorKind,
  result?: CorrectionOut,
): { id: string; kind: MonitorKind } | null {
  const id = result?.new_transaction?.id;
  if (!id || mode === "void") return null;
  if (mode === "switch") return { id, kind: currentKind === "dispatch" ? "receipt" : "dispatch" };
  return { id, kind: currentKind };
}

/** D28 correction details of one row, from the monitor API's read-only fields. */
export function CorrectionNotes({ e }: { e: MonitorEvent }) {
  const eqLink = (l: MonitorCorrectionLink) => (
    <Link to={`/equipment/${l.equipment_id}`} className="font-medium underline">
      {l.bcm_code ?? "-"}
    </Link>
  );
  const to = e.corrected_to;
  const from = e.corrected_from;
  return (
    <>
      {e.voided && (
        <span className="ml-2 text-xs font-medium text-status-repair" data-testid="voided-badge">
          ยกเลิกแล้ว{e.void_reason ? ` (${e.void_reason})` : ""}
        </span>
      )}
      {to?.type === "change_device" && (
        <span className="ml-2 text-xs" data-testid="corrected-to">
          เปลี่ยนเป็น {eqLink(to)}
        </span>
      )}
      {to?.type === "switch_action" && (
        <span className="ml-2 text-xs" data-testid="corrected-to">
          สลับเป็น{to.kind === "receipt" ? "รับคืน" : "เบิกจ่าย"}
        </span>
      )}
      {from?.type === "change_device" && (
        <span className="ml-2 text-xs" data-testid="corrected-from">
          เปลี่ยนจาก {eqLink(from)}
        </span>
      )}
      {from?.type === "switch_action" && (
        <span className="ml-2 text-xs" data-testid="corrected-from">
          สลับจาก{from.kind === "receipt" ? "รับคืน" : "เบิกจ่าย"}
        </span>
      )}
    </>
  );
}

/** Opens the existing D28 correction menu for one transaction. The full
 *  transaction is fetched on demand; corrections go through the existing
 *  dispatch/receipt correction services only. */
function MonitorCorrection({
  transactionId,
  onResult,
}: {
  transactionId: string;
  onResult: (mode: CorrectionMode, outcome?: CorrectionOut) => void;
}) {
  const [requested, setRequested] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // Cached by React Query: re-opening (or re-expanding the card) does not refetch.
  const tx = useQuery({
    queryKey: ["transactions", "monitor-correction", transactionId],
    queryFn: () => getTransaction(transactionId),
    enabled: requested,
    staleTime: 60_000,
  });
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <span className="ml-2 inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={requested && tx.isLoading}
        onClick={() => {
          setRequested(true);
          setMenuOpen(true);
        }}
        className="min-h-11 rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-medium"
      >
        แก้ไขรายการ
      </button>
      {requested && tx.isLoading && <span className="text-xs">กำลังโหลด...</span>}
      {requested && tx.isError && <span role="alert" className="text-xs">โหลดรายการไม่สำเร็จ</span>}
      {tx.data && (
        <TransactionCorrectionMenu
          transaction={tx.data}
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          onCorrected={(message, result) => {
            setNotice(message);
            void invalidateOperationalData();
            if (result) onResult(result.mode, result.outcome);
          }}
        />
      )}
      {notice && <span role="status" className="text-xs">{notice}</span>}
    </span>
  );
}

export function MonitorPage() {
  const [kind, setKind] = useState<MonitorKind>("dispatch");
  const [view, setView] = useState<"events" | "cuffs">("events");
  const [wardId, setWardId] = useState<string | null>(null);
  const [wardText, setWardText] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [jobKey, setJobKey] = useState<string | null>(null);
  const [checksEdit, setChecksEdit] = useState<{ jobKey: string; eventId?: string } | null>(null);
  const [focus, setFocus] = useState<{ id: string; kind: MonitorKind } | null>(null);
  const [choice, setChoice] = useState<MonitorRangeChoice>(() => loadChoice());
  const q = useDebounce(search.trim(), 300);

  const wards = useQuery({
    queryKey: ["wards"],
    queryFn: listWards,
    staleTime: 5 * 60_000,
  });

  // Window chosen with the range chips (default: current business date + the
  // previous one). An invalid custom range keeps the last valid window applied
  // and shows the reason; the backend enforces the same 92-day cap.
  const lastValid = useRef(defaultRange());
  const resolved = resolveRange(choice);
  if (resolved) lastValid.current = resolved;
  const { from, to } = resolved ?? lastValid.current;
  const customError = choice.preset === "custom" ? customRangeError(choice.from, choice.to) : null;
  const pickChoice = (next: MonitorRangeChoice) => {
    setChoice(next);
    saveChoice(next);
  };
  const filters = {
    ward_id: wardId ?? undefined,
    q: q || undefined,
    business_date_from: from,
    business_date_to: to,
  };

  // Only the active tab is polled in full; the other tab fetches just its count.
  const active = useInfiniteQuery({
    queryKey: ["monitor-events", kind, wardId, q, from, to],
    queryFn: ({ pageParam }) =>
      fetchMonitorEvents({
        kind,
        ...filters,
        include_voided: true, // read-only: voided rows are shown struck through, never counted
        limit: 100,
        cursor: pageParam ?? undefined,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    refetchInterval: MONITOR_REFRESH_MS,
    refetchIntervalInBackground: false, // no polling while the tab is hidden
    staleTime: 10_000, // re-mounting shows cached rows at once; no duplicate fetch on mount
    // Keep showing the previous rows while a filter/range change loads (same tab only,
    // so a tab switch never shows the other tab's rows under the wrong label).
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === kind ? prev : undefined),
  });
  const otherKind: MonitorKind = kind === "dispatch" ? "receipt" : "dispatch";
  const otherCount = useQuery({
    queryKey: ["monitor-count", otherKind, wardId, q, from, to],
    queryFn: () =>
      // count_only: the server runs one COUNT, no rows, cuffs or correction links.
      fetchMonitorEvents({ kind: otherKind, ...filters, count_only: true, limit: 1 }),
    refetchInterval: MONITOR_REFRESH_MS,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  });
  const activeTotal = active.data?.pages[0]?.total ?? undefined;
  const counts = {
    dispatch: kind === "dispatch" ? activeTotal : otherCount.data?.total,
    receipt: kind === "receipt" ? activeTotal : otherCount.data?.total,
  };

  const updatedAt = active.dataUpdatedAt;
  const allItems = useMemo(
    () => active.data?.pages.flatMap((p) => p.items) ?? [],
    [active.data],
  );
  // Owner 2026-12-14: list every device type, not only the types on the pages loaded so far.
  const categories = useQuery({ queryKey: ["categories"], queryFn: listCategories, staleTime: 10 * 60_000 });
  const categoryOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...(categories.data ?? []).map((c) => c.name),
          ...allItems.map((i) => i.equipment.category).filter((c): c is string => !!c),
        ]),
      ).sort(),
    [allItems, categories.data],
  );
  const loadedItems = useMemo(
    () => (category ? allItems.filter((i) => i.equipment.category === category) : allItems),
    [allItems, category],
  );
  const groups = useMemo(() => groupEvents(loadedItems), [loadedItems]);
  // Badges only render inside an expanded submission, so look up just those rows.
  const keyingIds = useMemo(
    () =>
      groups.flatMap((g) =>
        g.submissions.filter((s) => open[s.key]).flatMap((s) => s.events.map((e) => e.id)),
      ),
    [groups, open],
  );
  const keying = useKeyingStatus(keyingIds);
  const partial = !!active.hasNextPage;

  // After a correction: expand + scroll to + highlight the resulting transaction
  // once it is loaded on the right tab.
  useEffect(() => {
    if (!focus || focus.kind !== kind) return;
    const sub = groups.flatMap((g) => g.submissions).find((s) => s.events.some((e) => e.id === focus.id));
    if (!sub) return;
    setOpen((o) => (o[sub.key] ? o : { ...o, [sub.key]: true }));
    const t = window.setTimeout(() => {
      document.getElementById(`monitor-tx-${focus.id}`)?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    }, 0);
    const clear = window.setTimeout(() => setFocus(null), 8000);
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(clear);
    };
  }, [focus, kind, groups]);

  const wardMatches = useMemo(() => {
    const t = wardText.trim().toLowerCase();
    if (!t) return [];
    return (wards.data ?? [])
      .filter((w) => w.name.toLowerCase().includes(t))
      .slice(0, 8);
  }, [wards.data, wardText]);
  const selectedWard = (wards.data ?? []).find((w) => w.id === wardId);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-3 p-4">
      <h1 className="text-xl font-semibold">Monitor การจ่าย/รับ</h1>

      <div role="tablist" className="grid grid-cols-2 gap-2">
        {(
          [
            ["dispatch", "จ่าย", counts.dispatch],
            ["receipt", "รับ", counts.receipt],
          ] as const
        ).map(([k, label, count]) => (
          <button
            key={k}
            role="tab"
            aria-selected={kind === k}
            onClick={() => setKind(k)}
            className={`rounded-lg px-3 py-2 text-sm font-medium ${
              kind === k
                ? "bg-status-borrowed/15 text-status-borrowed"
                : "surface"
            }`}
          >
            {label} ({count ?? 0})
          </button>
        ))}
      </div>

      <div
        role="tablist"
        aria-label="มุมมอง"
        className="grid grid-cols-2 gap-2"
      >
        {(
          [
            ["events", "รายการจ่าย/รับ"],
            ["cuffs", "Cuff ค้าง"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            role="tab"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium ${view === v ? "bg-amber-500/15 text-amber-400" : "surface"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {view === "cuffs" && <CuffsOutstandingPanel readOnly />}

      {view === "events" && (
        <>
          <div className="flex flex-col gap-2">
            <input
              aria-label="ค้นหาหอผู้ป่วย"
              placeholder="ค้นหาหอผู้ป่วย"
              value={wardText}
              onChange={(e) => setWardText(e.target.value)}
              className="surface rounded-lg border px-3 py-2 text-sm"
            />
            <div className="flex flex-wrap gap-2">
              {selectedWard && (
                <button
                  type="button"
                  aria-label={`ล้างตัวกรอง ${selectedWard.name}`}
                  onClick={() => setWardId(null)}
                  className="rounded-full bg-status-borrowed/15 px-3 py-1 text-xs text-status-borrowed"
                >
                  {selectedWard.name} ×
                </button>
              )}
              {wardMatches
                .filter((w) => w.id !== wardId)
                .map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => {
                      setWardId(w.id);
                      setWardText("");
                    }}
                    className="surface rounded-full border px-3 py-1 text-xs"
                  >
                    {w.name}
                  </button>
                ))}
            </div>
            <input
              aria-label="ค้นหา BCM / ชื่อผู้ปฏิบัติ"
              placeholder="ค้นหา BCM / ชื่อผู้ปฏิบัติ"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="surface rounded-lg border px-3 py-2 text-sm"
            />
            <select
              aria-label="ชนิดเครื่อง"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="surface rounded-lg border px-3 py-2 text-sm"
            >
              <option value="">ทุกชนิด</option>
              {categoryOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-2" role="group" aria-label="ช่วงวันที่">
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  aria-pressed={choice.preset === p.value}
                  onClick={() =>
                    pickChoice(
                      p.value === "custom" && choice.preset !== "custom"
                        ? { preset: "custom", from, to }
                        : { ...choice, preset: p.value },
                    )
                  }
                  className={`min-h-11 rounded-full border px-3 text-xs font-medium ${
                    choice.preset === p.value
                      ? "border-transparent bg-status-borrowed/15 text-status-borrowed"
                      : "surface"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {choice.preset === "custom" && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-1">
                  จาก
                  <input
                    type="date"
                    aria-label="วันที่เริ่มต้น"
                    value={choice.from}
                    max={choice.to || undefined}
                    onChange={(e) => pickChoice({ ...choice, from: e.target.value })}
                    className="surface min-h-11 rounded-lg border px-2 text-sm"
                  />
                </label>
                <label className="flex items-center gap-1">
                  ถึง
                  <input
                    type="date"
                    aria-label="วันที่สิ้นสุด"
                    value={choice.to}
                    min={choice.from || undefined}
                    onChange={(e) => pickChoice({ ...choice, to: e.target.value })}
                    className="surface min-h-11 rounded-lg border px-2 text-sm"
                  />
                </label>
                <span className="text-[var(--text-muted)]">สูงสุด {MAX_RANGE_DAYS} วัน</span>
              </div>
            )}
            {customError && (
              <p role="alert" className="text-xs text-status-repair" data-testid="range-error">
                {customError}
              </p>
            )}
          </div>

          <p
            className="text-xs text-[var(--text-muted)]"
            data-testid="monitor-updated"
          >
            อัปเดตล่าสุด {updatedAt ? hhmmss(new Date(updatedAt)) : "--:--:--"}
          </p>

          {active.isLoading && <ListSkeleton rows={5} rowClassName="h-12" />}
          <UpdatingHint active={active.isFetching && !active.isFetchingNextPage && !active.isLoading} />
          {active.isError && <p role="alert">ไม่สามารถโหลดข้อมูลได้</p>}
          {!active.isLoading && !active.isError && groups.length === 0 && (
            <p>ไม่มีรายการ</p>
          )}

          {activeTotal !== undefined && activeTotal > loadedItems.length && (
            <p className="text-xs" data-testid="monitor-shown">
              แสดง {loadedItems.length} จาก {activeTotal} รายการ
            </p>
          )}

          {groups.map((g, gi) => (
            <section
              key={g.key}
              aria-label={`${g.date} ${g.shift}`}
              className="flex flex-col gap-2"
            >
              <h2 className="text-sm font-semibold">
                {g.date} · {g.shift === "day" ? "Day" : "Night"}{" "}
                <span className="font-normal text-[var(--text-muted)]">
                  ({g.submissions.length} ครั้ง / {g.equipmentCount} เครื่อง
                  {partial && gi === groups.length - 1 ? " · ยังไม่ครบ" : ""})
                </span>
              </h2>
              {g.submissions.map((s) => {
                const expanded = !!open[s.key];
                return (
                  <div key={s.key} className="surface rounded-lg border">
                    {/* Wraps: on a phone the job actions drop below the summary instead of
                        crushing it to one character per line. */}
                    <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() =>
                        setOpen((o) => ({ ...o, [s.key]: !o[s.key] }))
                      }
                      className="flex min-w-0 flex-[1_1_15rem] items-center justify-between gap-2 px-3 py-2 text-left text-sm"
                    >
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <strong>{s.ward}</strong>
                        {" "}
                        ·{" "}
                        {s.events[0].kind === "dispatch" ? "ผู้รับ" : "ผู้ส่งคืน"}
                        :{" "}
                        <span className="rounded bg-sky-500/15 px-1 font-semibold text-sky-700 dark:text-sky-300">{s.contact ?? "-"}</span>
                        {" "}· ผู้คีย์:{" "}
                        <span className="rounded bg-violet-500/15 px-1 font-semibold text-violet-700 dark:text-violet-300">{s.operator}</span>
                        {s.cuffsOutstanding && (
                          <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-400">
                            Cuff ค้าง
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 whitespace-nowrap text-xs">
                        {s.time} · {s.events.filter((e) => !e.voided).length} เครื่อง
                      </span>
                    </button>
                    {s.events.some((e) => !e.voided) && (
                      <div className="ml-auto flex shrink-0 flex-wrap justify-end gap-2 px-2 pb-2 sm:pb-0">
                        <button
                          type="button"
                          onClick={() => setJobKey(s.key)}
                          className="min-h-11 whitespace-nowrap rounded-lg border border-[var(--border)] px-3 text-xs font-medium"
                        >
                          แก้ไขงานนี้
                        </button>
                        {s.events.some(isCheckEditable) && (
                          <button
                            type="button"
                            onClick={() => setChecksEdit({ jobKey: s.key })}
                            className="min-h-11 whitespace-nowrap rounded-lg border border-[var(--border)] px-3 text-xs font-medium"
                          >
                            แก้ไขเครื่องมือเสริม
                          </button>
                        )}
                      </div>
                    )}
                    </div>
                    {expanded && (
                      <ul className="border-t px-3 py-2 text-sm">
                        {s.events.map((e) => (
                          <li
                            key={e.id}
                            id={`monitor-tx-${e.id}`}
                            data-highlight={focus?.id === e.id ? "true" : undefined}
                            className={focus?.id === e.id ? "rounded bg-amber-500/20 ring-2 ring-amber-400" : undefined}
                          >
                            <span className={e.voided ? "line-through opacity-70" : undefined}>
                            <Link
                              to={`/equipment/${e.equipment.id}`}
                              className="font-medium underline"
                            >
                              {e.equipment.bcm_code ?? e.equipment.name}
                            </Link>
                            <SourceBadge source={e.equipment.equipment_source} />
                            {e.kind === "receipt" && !e.voided && e.returned_from_ward?.name && (
                              <span className="ml-2 text-xs" data-testid="returned-from">
                                คืนจาก: {e.returned_from_ward.name}
                              </span>
                            )}
                            <span className="ml-2">
                              {e.voided ? <span className="sr-only">-</span> : <ChecksSummary e={e} />}
                            </span>
                            </span>
                            <CorrectionNotes e={e} />
                            <KeyingBadge badge={keying?.[e.id]?.[e.kind]} />
                            {!e.voided && e.has_hn && (
                              <span className="ml-2">
                                <HnReveal transactionId={e.id} compact />
                              </span>
                            )}
                            {/* Roadmap PR34 (D15): open dispatch without HN = Standby. */}
                            {!e.voided && e.kind === "dispatch" && e.is_open && !e.has_hn && (
                              <span className="ml-2">
                                <AddHnAction transactionId={e.id} onAdded={() => void active.refetch()} />
                              </span>
                            )}
                            {/* D47: only the latest event is editable, so say where to go instead of hiding it silently. */}
                            {!e.voided && e.kind === "dispatch" && !e.is_open && (
                              <span className="ml-2 text-xs text-[var(--text-muted)]" data-testid="checks-locked">
                                {e.close_reason
                                  ? "เบิกซ้ำแล้ว · แก้ไขเครื่องมือเสริมได้ที่รายการล่าสุด"
                                  : "รับคืนแล้ว · แก้ไขเครื่องมือเสริมได้ที่แท็บ รับ"}
                              </span>
                            )}
                            {isCheckEditable(e) && (
                              <button
                                type="button"
                                onClick={() => setChecksEdit({ jobKey: s.key, eventId: e.id })}
                                className="ml-2 min-h-11 rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-medium"
                              >
                                แก้ไขเครื่องมือเสริม
                              </button>
                            )}
                            {!e.voided && (
                              <MonitorCorrection
                                transactionId={e.id}
                                onResult={(mode, outcome) => {
                                  const f = correctionFocus(mode, e.kind, outcome);
                                  if (!f) return;
                                  setFocus(f);
                                  setKind(f.kind);
                                }}
                              />
                            )}
                            {!e.voided && e.cuffs_outstanding &&
                              Object.values(e.cuffs_outstanding).some(
                                (n) => n > 0,
                              ) && (
                                <span className="ml-2 text-xs text-amber-400">
                                  Cuff ค้าง ({cuffSummary(e.cuffs_outstanding)})
                                </span>
                              )}
                            {e.kind === "receipt" && e.receipt_outcome && (
                              <span
                                data-testid="receipt-outcome"
                                className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold text-white ${e.receipt_outcome === "usable" ? "bg-green-700" : "bg-red-600"}`}
                              >
                                {e.receipt_outcome === "usable" ? "ใช้งานได้" : "ชำรุด"}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </section>
          ))}
          {(() => {
            const job = groups.flatMap((g) => g.submissions).find((x) => x.key === jobKey);
            return job ? (
              <MonitorJobDialog
                events={job.events}
                title={`${job.ward} · ${job.time}`}
                renderDevice={(e) => (
                  <MonitorCorrection
                    transactionId={e.id}
                    onResult={(mode, outcome) => {
                      const f = correctionFocus(mode, e.kind, outcome);
                      if (!f) return;
                      setFocus(f);
                      setKind(f.kind);
                      setJobKey(null);
                    }}
                  />
                )}
                onClose={() => setJobKey(null)}
                onFinished={(f) => {
                  void invalidateOperationalData();
                  if (f) {
                    setFocus(f);
                    setKind(f.kind);
                  }
                }}
              />
            ) : null;
          })()}
          {checksEdit && (
            <EditJobChecksModal
              jobs={groups.flatMap((g) => g.submissions).map((x) => ({ key: x.key, label: `${x.ward} · ${x.time}`, events: x.events }))}
              initialJobKey={checksEdit.jobKey}
              initialEventId={checksEdit.eventId}
              onClose={() => setChecksEdit(null)}
              onSaved={() => void invalidateOperationalData()}
            />
          )}
          {partial && (
            <button
              type="button"
              onClick={() => active.fetchNextPage()}
              disabled={active.isFetchingNextPage}
              className="surface rounded-lg border px-3 py-2 text-sm"
            >
              โหลดเพิ่ม
            </button>
          )}
        </>
      )}
    </div>
  );
}
