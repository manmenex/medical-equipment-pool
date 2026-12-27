import { useQuery } from "@tanstack/react-query";

import { CollapsibleSection } from "@/components/CollapsibleSection";
import { canViewPerf, useAuth } from "@/hooks/useAuth";
import { fetchPerf, readNavigationTiming } from "@/services/perf";

const ms = (v: number | null) => (v == null ? "-" : `${Math.round(v)} ms`);

function PerfInner() {
  const perf = useQuery({ queryKey: ["admin-perf"], queryFn: fetchPerf, retry: false });
  const nav = readNavigationTiming();
  const rows = [...(perf.data?.routes ?? [])].sort((a, b) => b.p95_ms - a.p95_ms || b.max_ms - a.max_ms);

  return (
    <CollapsibleSection id="perf" title="ประสิทธิภาพ" hint="เวลาตอบสนองของเซิร์ฟเวอร์และการโหลดหน้าบนเครื่องนี้">
      <section className="flex flex-col gap-1" aria-label="การโหลดหน้าบนเครื่องนี้">
        <h3 className="text-sm font-medium">การโหลดหน้าบนเครื่องนี้</h3>
        {nav ? (
          <dl className="grid grid-cols-2 gap-x-3 text-sm sm:grid-cols-4">
            <dt className="text-[var(--text-muted)]">รอคำตอบแรก (TTFB)</dt>
            <dd data-testid="nav-ttfb">{ms(nav.ttfb)}</dd>
            <dt className="text-[var(--text-muted)]">DOM พร้อม</dt>
            <dd data-testid="nav-dcl">{ms(nav.domContentLoaded)}</dd>
            <dt className="text-[var(--text-muted)]">โหลดครบ</dt>
            <dd data-testid="nav-load">{ms(nav.load)}</dd>
            <dt className="text-[var(--text-muted)]">ขนาดที่ดาวน์โหลด</dt>
            <dd>{nav.transferSize == null ? "-" : `${Math.round(nav.transferSize / 1024)} KB`}</dd>
          </dl>
        ) : (
          <div className="text-sm text-[var(--text-muted)]">เบราว์เซอร์นี้ไม่รายงานข้อมูลการโหลดหน้า</div>
        )}
      </section>

      <section className="flex flex-col gap-1" aria-label="เวลาตอบสนองของเซิร์ฟเวอร์">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">เซิร์ฟเวอร์ (ช้าสุดก่อน)</h3>
          <button
            type="button"
            className="min-h-[44px] rounded-lg border border-[var(--border)] px-3 text-sm"
            onClick={() => void perf.refetch()}
          >
            รีเฟรช
          </button>
        </div>
        {perf.isLoading && <div className="text-sm text-[var(--text-muted)]">กำลังโหลด...</div>}
        {perf.isError && (
          <div role="alert" className="text-sm text-status-repair">
            โหลดข้อมูลประสิทธิภาพไม่สำเร็จ
          </div>
        )}
        {perf.data && rows.length === 0 && <div className="text-sm text-[var(--text-muted)]">ยังไม่มีข้อมูล</div>}
        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[var(--text-muted)]">
                <tr>
                  <th className="py-1 pr-2">เส้นทาง</th>
                  <th className="px-1 text-right">จำนวน</th>
                  <th className="px-1 text-right">p50</th>
                  <th className="px-1 text-right">p95</th>
                  <th className="px-1 text-right">สูงสุด</th>
                  <th className="px-1 text-right">DB (คำสั่ง / ms)</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.method} ${r.route}`} className="border-t border-[var(--border)]">
                    <td className="py-1 pr-2 font-mono">
                      {r.method} {r.route}
                    </td>
                    <td className="px-1 text-right">{r.count}</td>
                    <td className="px-1 text-right">{Math.round(r.p50_ms)}</td>
                    <td className="px-1 text-right">{Math.round(r.p95_ms)}</td>
                    <td className="px-1 text-right">{Math.round(r.max_ms)}</td>
                    <td className="px-1 text-right">
                      {r.db_queries_avg} / {Math.round(r.db_ms_avg)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {perf.data && (
          <div className="text-xs text-[var(--text-muted)]">
            {perf.data.window} คำขอล่าสุดต่อเส้นทาง · เตือนเมื่อช้ากว่า {perf.data.slow_threshold_ms} ms · ข้อมูลหายเมื่อรีสตาร์ทเซิร์ฟเวอร์
          </div>
        )}
      </section>
    </CollapsibleSection>
  );
}

export function PerfSection() {
  const { user } = useAuth();
  if (!canViewPerf(user)) return null;
  return <PerfInner />;
}
