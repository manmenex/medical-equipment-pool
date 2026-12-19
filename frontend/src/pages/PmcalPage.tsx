import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { ListSkeleton } from "@/components/Skeleton";
import { useDebounce } from "@/hooks/useDebounce";
import { apiErrorMessage } from "@/services/api";
import { PmcalRescheduleDialog } from "@/pages/PmcalRescheduleDialog";
import { monthKey, PmcalByDepartment, PmcalCalendar } from "@/pages/PmcalViews";
import {
  downloadPmcalExport,
  fetchPmcalJobs,
  fetchPmcalSummary,
  type PmcalFilters,
  type PmcalJob,
  type PmcalKind,
  type PmcalState,
} from "@/services/pmcal";

// D51/D52 (PM/CAL PR3): read-only overview of PM/CAL work orders mirrored from N Smart.
// N Smart stays the record; closing/rescheduling come in later PRs.
const PAGE = 50;

const STATE: Record<PmcalState, { th: string; cls: string }> = {
  overdue: { th: "เลยกำหนด", cls: "bg-red-100 text-red-800" },
  due: { th: "ยังไม่เสร็จ", cls: "bg-amber-100 text-amber-900" },
  done: { th: "เสร็จแล้ว", cls: "bg-green-100 text-green-800" },
};

const fmtDate = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", day: "2-digit", month: "short", year: "2-digit" }).format(
        new Date(`${iso}T00:00:00+07:00`),
      )
    : "-";

const fmtTime = (iso: string) =>
  new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));

const dash = (v: string | number | null) => (v === null || v === "" ? "-" : String(v));

function StateBadge({ s }: { s: PmcalState }) {
  return <span className={`rounded px-1.5 py-0.5 text-xs ${STATE[s].cls}`}>{STATE[s].th}</span>;
}

function Bcm({ j }: { j: PmcalJob }) {
  if (!j.bcm_code) return <span>-</span>;
  if (!j.pool_equipment_id) return <span className="font-medium">{j.bcm_code}</span>;
  return (
    <Link to={`/equipment/${j.pool_equipment_id}`} className="font-medium underline" title="เครื่องนี้อยู่ใน Pool">
      {j.bcm_code}
    </Link>
  );
}

const attach = (v: boolean | null) => (v === null ? "-" : v ? "มี" : "ไม่มี");

function ReschedButton({ j, onOpen }: { j: PmcalJob; onOpen: (j: PmcalJob) => void }) {
  const r = j.reschedule;
  return (
    <button type="button" className="underline" onClick={() => onOpen(j)} aria-label={`เลื่อนนัด ${j.work_order}`}>
      {r ? `→ ${fmtDate(r.new_date)}${r.new_time ? ` ${r.new_time.slice(0, 5)}` : ""}` : "เลื่อน"}
      {j.reschedule_count ? ` (${j.reschedule_count})` : ""}
    </button>
  );
}

export function PmcalPage() {
  const [filters, setFilters] = useState<PmcalFilters>({});
  const [offset, setOffset] = useState(0);
  const [resched, setResched] = useState<PmcalJob | null>(null);
  const [view, setView] = useState<"list" | "calendar" | "department">("list");
  const [month, setMonth] = useState(() => monthKey(new Date()));
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  // Search text waits for a short pause before it queries (one request, not one per key).
  const [qText, setQText] = useState("");
  const q = useDebounce(qText.trim(), 300);
  const applied: PmcalFilters = { ...filters, q: q || undefined };

  const set = (patch: PmcalFilters) => {
    setFilters((f) => ({ ...f, ...patch }));
    setOffset(0);
  };

  const summary = useQuery({
    queryKey: ["pmcal", "summary", filters.year, filters.department],
    queryFn: () => fetchPmcalSummary(filters.year, filters.department),
  });
  const jobs = useQuery({
    queryKey: ["pmcal", "jobs", applied, offset],
    queryFn: () => fetchPmcalJobs(applied, offset, PAGE),
    placeholderData: keepPreviousData,
    enabled: view === "list",
  });

  const onExport = async (format: "csv" | "xlsx") => {
    setExporting(true);
    setExportError(null);
    try {
      await downloadPmcalExport(applied, format);
    } catch (e) {
      setExportError(apiErrorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  const s = summary.data;
  const data = jobs.data;
  const noData = s && s.kinds.every((k) => k.total === 0) && !filters.year && !filters.department;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h1 className="text-lg font-semibold">PM / CAL</h1>
      <p className="text-xs opacity-70">
        ข้อมูลจาก N Smart (อ่านอย่างเดียว){s?.last_synced_at ? ` · ซิงก์ล่าสุด ${fmtTime(s.last_synced_at)}` : ""}
      </p>
      {summary.isError && <p className="text-sm text-red-600">{apiErrorMessage(summary.error)}</p>}
      {noData && <p className="text-sm text-[var(--text-muted)]">ยังไม่มีข้อมูล PM/CAL จาก N Smart</p>}

      {s && !noData && (
        <section aria-label="สรุป" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {s.kinds.map((k) => (
            <div key={k.kind} className="surface col-span-2 flex flex-col gap-1 rounded-xl border p-3 text-sm" data-testid={`summary-${k.kind}`}>
              <div className="font-semibold">
                {k.kind} · ทั้งหมด {k.total}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="underline" onClick={() => set({ kind: k.kind, state: "overdue" })}>
                  เลยกำหนด {k.overdue}
                </button>
                <button type="button" className="underline" onClick={() => set({ kind: k.kind, state: "due" })}>
                  ยังไม่เสร็จ {k.due}
                </button>
                <span>เดือนนี้ {k.due_this_month}</span>
                <button type="button" className="underline" onClick={() => set({ kind: k.kind, state: "done" })}>
                  เสร็จแล้ว {k.done}
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      <section aria-label="ตัวกรอง" className="flex flex-wrap items-end gap-2 text-sm">
        <label className="flex flex-col">
          ประเภท
          <select value={filters.kind ?? ""} onChange={(e) => set({ kind: (e.target.value || undefined) as PmcalKind | undefined })}>
            <option value="">ทั้งหมด</option>
            <option value="PM">PM</option>
            <option value="CAL">CAL</option>
          </select>
        </label>
        <label className="flex flex-col">
          สถานะ
          <select value={filters.state ?? ""} onChange={(e) => set({ state: (e.target.value || undefined) as PmcalState | undefined })}>
            <option value="">ทั้งหมด</option>
            <option value="overdue">เลยกำหนด</option>
            <option value="due">ยังไม่เสร็จ</option>
            <option value="done">เสร็จแล้ว</option>
          </select>
        </label>
        <label className="flex flex-col">
          ปีแผน
          <select value={filters.year ?? ""} onChange={(e) => set({ year: e.target.value ? Number(e.target.value) : undefined })}>
            <option value="">ทุกปี</option>
            {s?.years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col">
          หน่วยงาน
          <select value={filters.department ?? ""} onChange={(e) => set({ department: e.target.value || undefined })}>
            <option value="">ทุกหน่วยงาน</option>
            {s?.departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col">
          แผนตั้งแต่
          <input type="date" value={filters.plan_from ?? ""} onChange={(e) => set({ plan_from: e.target.value || undefined })} />
        </label>
        <label className="flex flex-col">
          ถึง
          <input type="date" value={filters.plan_to ?? ""} onChange={(e) => set({ plan_to: e.target.value || undefined })} />
        </label>
        <label className="flex flex-col">
          ค้นหา
          <input
            type="search"
            placeholder="BCM / ใบงาน / ชื่อเครื่อง"
            value={qText}
            onChange={(e) => {
              setQText(e.target.value);
              setOffset(0);
            }}
          />
        </label>
        <button type="button" className="rounded-lg border px-3 py-2" onClick={() => {
            setFilters({});
            setQText("");
            setOffset(0);
          }}>
          ล้างตัวกรอง
        </button>
        <button type="button" className="rounded-lg border px-3 py-2" onClick={() => onExport("csv")} disabled={exporting}>
          {exporting ? "กำลังส่งออก..." : "ส่งออก CSV"}
        </button>
        <button type="button" className="rounded-lg border px-3 py-2" onClick={() => onExport("xlsx")} disabled={exporting}>
          ส่งออก Excel
        </button>
      </section>
      {exportError && <p className="text-sm text-red-600">{exportError}</p>}

      <div role="tablist" aria-label="มุมมอง" className="flex gap-2 text-sm">
        {(
          [
            ["list", "รายการ"],
            ["calendar", "ปฏิทิน"],
            ["department", "ตามหน่วยงาน"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            className={`rounded-lg border px-3 py-1 ${view === v ? "font-semibold" : "opacity-70"}`}
            onClick={() => setView(v)}
          >
            {label}
          </button>
        ))}
      </div>

      {view === "calendar" && (
        <PmcalCalendar
          filters={applied}
          month={month}
          onMonth={setMonth}
          onPickDay={(day) => {
            set({ plan_from: day, plan_to: day });
            setView("list");
          }}
        />
      )}
      {view === "department" && (
        <PmcalByDepartment
          filters={applied}
          onPick={(department) => {
            set({ department });
            setView("list");
          }}
        />
      )}

      {view === "list" && jobs.isLoading && <ListSkeleton rows={5} rowClassName="h-9" label="กำลังโหลด..." />}
      {view === "list" && jobs.isError && <p className="text-sm text-red-600">{apiErrorMessage(jobs.error)}</p>}
      {view === "list" && data && (
        <>
          <p className="text-sm">พบ {data.total} รายการ</p>
          {data.items.length === 0 && !noData && <p className="text-sm text-[var(--text-muted)]">ไม่พบรายการตามตัวกรอง</p>}
          <div className="hidden overflow-x-auto md:block" data-testid="pmcal-table">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th>ประเภท</th>
                  <th>ใบงาน</th>
                  <th>BCM</th>
                  <th>เครื่อง</th>
                  <th>หน่วยงาน</th>
                  <th>วันที่แผน</th>
                  <th>วันที่เสร็จ</th>
                  <th>สถานะ</th>
                  <th>N Smart</th>
                  <th>ไฟล์แนบ</th>
                  <th>เลื่อนนัด</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((j) => (
                  <tr key={j.id}>
                    <td>{j.kind}</td>
                    <td>{j.work_order}</td>
                    <td>
                      <Bcm j={j} />
                    </td>
                    <td>{dash(j.equipment_name)}</td>
                    <td>{dash(j.department)}</td>
                    <td>{fmtDate(j.plan_date)}</td>
                    <td>{fmtDate(j.complete_date)}</td>
                    <td>
                      <StateBadge s={j.state} />
                    </td>
                    <td>{dash(j.job_status)}</td>
                    <td>{attach(j.has_attachment)}</td>
                    <td>
                      <ReschedButton j={j} onOpen={setResched} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-2 md:hidden" data-testid="pmcal-cards">
            {data.items.map((j) => (
              <li key={j.id} className="surface flex flex-col gap-1 rounded-xl border p-3 text-sm">
                <div className="flex items-baseline justify-between gap-2">
                  <span>
                    {j.kind} · {j.work_order} · <Bcm j={j} />
                  </span>
                  <StateBadge s={j.state} />
                </div>
                {j.equipment_name && <div>{j.equipment_name}</div>}
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  <dt className="opacity-70">หน่วยงาน</dt>
                  <dd>{dash(j.department)}</dd>
                  <dt className="opacity-70">แผน / เสร็จ</dt>
                  <dd>
                    {fmtDate(j.plan_date)} / {fmtDate(j.complete_date)}
                  </dd>
                  <dt className="opacity-70">ไฟล์แนบ</dt>
                  <dd>{attach(j.has_attachment)}</dd>
                  <dt className="opacity-70">เลื่อนนัด</dt>
                  <dd>
                    <ReschedButton j={j} onOpen={setResched} />
                  </dd>
                </dl>
              </li>
            ))}
          </ul>
          {data.total > PAGE && (
            <div className="flex items-center gap-3 text-sm">
              <button type="button" className="rounded-lg border px-3 py-2" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                ก่อนหน้า
              </button>
              <span>
                {offset + 1}–{Math.min(offset + PAGE, data.total)} จาก {data.total}
              </span>
              <button type="button" className="rounded-lg border px-3 py-2" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>
                ถัดไป
              </button>
            </div>
          )}
        </>
      )}
      {resched && <PmcalRescheduleDialog job={resched} onClose={() => setResched(null)} />}
    </div>
  );
}
