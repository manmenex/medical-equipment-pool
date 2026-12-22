import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { ListSkeleton } from "@/components/Skeleton";
import { apiErrorMessage } from "@/services/api";
import { fetchPmcalByDepartment, fetchPmcalCalendar, type PmcalFilters } from "@/services/pmcal";

// D52 (PM/CAL PR3b): calendar and by-department views over the same filters as the list.
const WEEKDAYS = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
const MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

const pad = (n: number) => String(n).padStart(2, "0");

export function monthKey(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

function shift(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  return monthKey(new Date(y, m - 1 + by, 1));
}

export function PmcalCalendar({
  filters,
  month,
  onMonth,
  onPickDay,
}: {
  filters: PmcalFilters;
  month: string;
  onMonth: (m: string) => void;
  onPickDay: (day: string) => void;
}) {
  const q = useQuery({
    queryKey: ["pmcal", "calendar", month, filters],
    queryFn: () => fetchPmcalCalendar(month, filters),
  });
  const [y, m] = month.split("-").map(Number);
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  const byDay = new Map<string, { PM: number; CAL: number; overdue: number }>();
  for (const r of q.data ?? []) {
    const e = byDay.get(r.day) ?? { PM: 0, CAL: 0, overdue: 0 };
    e[r.kind] += r.total;
    e.overdue += r.overdue;
    byDay.set(r.day, e);
  }
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];

  return (
    <section aria-label="ปฏิทิน" className="flex flex-col gap-2 text-sm">
      <div className="flex items-center gap-2">
        <button type="button" className="rounded-lg border px-2 py-1" onClick={() => onMonth(shift(month, -1))} aria-label="เดือนก่อน">
          ‹
        </button>
        <span className="font-semibold" data-testid="calendar-month">
          {MONTHS[m - 1]} {y + 543}
        </span>
        <button type="button" className="rounded-lg border px-2 py-1" onClick={() => onMonth(shift(month, 1))} aria-label="เดือนถัดไป">
          ›
        </button>
        <span className="text-xs opacity-70">ตามวันที่แผน · กดวันเพื่อดูรายการ</span>
      </div>
      {q.isLoading && <ListSkeleton rows={3} rowClassName="h-9" label="กำลังโหลด..." />}
      {q.isError && <p className="text-red-600">{apiErrorMessage(q.error)}</p>}
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAYS.map((w) => (
          <div key={w} className="text-center text-xs opacity-70">
            {w}
          </div>
        ))}
        {cells.map((d, i) => {
          if (d === null) return <div key={`b${i}`} />;
          const key = `${month}-${pad(d)}`;
          const e = byDay.get(key);
          return (
            <button
              key={key}
              type="button"
              disabled={!e}
              onClick={() => onPickDay(key)}
              data-testid={`day-${key}`}
              className={`surface flex min-h-14 flex-col items-start rounded-lg border p-1 text-left ${e ? "" : "opacity-50"} ${e?.overdue ? "border-red-500" : ""}`}
            >
              <span className="text-xs">{d}</span>
              {e?.PM ? <span className="text-xs">PM {e.PM}</span> : null}
              {e?.CAL ? <span className="text-xs">CAL {e.CAL}</span> : null}
              {e?.overdue ? <span className="text-xs text-red-600">เลย {e.overdue}</span> : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function PmcalByDepartment({ filters, onPick }: { filters: PmcalFilters; onPick: (department: string) => void }) {
  const q = useQuery({ queryKey: ["pmcal", "by-department", filters], queryFn: () => fetchPmcalByDepartment(filters) });
  if (q.isLoading) return <ListSkeleton rows={5} rowClassName="h-9" label="กำลังโหลด..." />;
  if (q.isError) return <p className="text-sm text-red-600">{apiErrorMessage(q.error)}</p>;
  const rows = q.data ?? [];
  if (rows.length === 0) return <p className="text-sm text-[var(--text-muted)]">ไม่พบรายการตามตัวกรอง</p>;
  return (
    <section aria-label="ตามหน่วยงาน" className="overflow-x-auto text-sm">
      <table className="w-full">
        <thead>
          <tr className="text-left">
            <th>หน่วยงาน</th>
            <th className="text-right">ทั้งหมด</th>
            <th className="text-right">เลยกำหนด</th>
            <th className="text-right">ยังไม่เสร็จ</th>
            <th className="text-right">เสร็จแล้ว</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.department ?? ""} className="border-t">
              <td>
                {r.department ? (
                  <button type="button" className="underline" onClick={() => onPick(r.department!)}>
                    {r.department}
                  </button>
                ) : (
                  <span className="opacity-70">(ไม่ระบุ)</span>
                )}
              </td>
              <td className="text-right">{r.total}</td>
              <td className={`text-right ${r.overdue ? "text-red-600" : ""}`}>{r.overdue}</td>
              <td className="text-right">{r.due}</td>
              <td className="text-right">{r.done}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
