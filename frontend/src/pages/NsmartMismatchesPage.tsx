import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";

import { ListSkeleton } from "@/components/Skeleton";
import { apiErrorMessage } from "@/services/api";
import { fetchNsmartMismatches, type NsmartMismatchRow } from "@/services/nsmartMismatches";

// D42: read-only. Staff resolve through the existing audited actions on the equipment page.
const KINDS: { kind: string; title: string; hint: string }[] = [
  { kind: "nsmart_lent_mep_returned", title: "N Smart ยังถูกยืม แต่ระบบนี้คืนแล้ว", hint: "ตรวจ N Smart หรือบันทึกให้ตรงกันที่หน้าเครื่อง" },
  { kind: "mep_out_nsmart_not_lent", title: "ระบบนี้ยังเบิกอยู่ แต่ N Smart ไม่ถูกยืม", hint: "ตรวจว่ารับคืนแล้วหรือยังไม่ได้คีย์ N Smart" },
  { kind: "ward_differs", title: "หน่วยงานไม่ตรงกัน", hint: "แก้ Ward ได้ที่หน้าเครื่อง" },
];

const STATUS_TH: Record<string, string> = {
  available_at_pool: "ว่างที่ Pool",
  issued_to_ward: "อยู่ที่ Ward",
  unavailable_defective: "ชำรุด",
  decommissioned: "ปลดระวาง",
};

const fmt = (iso: string) =>
  new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));

const dash = (v: string | null) => v || "-";

function BcmLink({ r }: { r: NsmartMismatchRow }) {
  if (!r.equipment_id) return <span className="font-medium">{r.bcm_code}</span>;
  return (
    <Link to={`/equipment/${r.equipment_id}`} className="font-medium underline">
      {r.bcm_code}
    </Link>
  );
}

function mepState(r: NsmartMismatchRow) {
  if (!r.equipment_id) return "ไม่พบเครื่องในระบบ";
  const s = STATUS_TH[r.mep_status ?? ""] ?? r.mep_status ?? "-";
  return r.mep_ward ? `${s} (${r.mep_ward})` : s;
}

function Resolved({ r }: { r: NsmartMismatchRow }) {
  return r.maybe_resolved ? (
    <span className="rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800">อาจแก้แล้ว</span>
  ) : null;
}

export function NsmartMismatchesPage() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["reports", "nsmart-mismatches"],
    queryFn: fetchNsmartMismatches,
    refetchInterval: 60_000,
  });

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h1 className="text-lg font-semibold">ไม่ตรงกับ N Smart</h1>
      {isLoading && <ListSkeleton rows={5} rowClassName="h-9" label="กำลังโหลด..." />}
      {isError && <p className="text-sm text-red-600">{apiErrorMessage(error)}</p>}
      {data && !data.has_snapshot && (
        <p className="text-sm text-[var(--text-muted)]">ยังไม่มีข้อมูลจากเครื่องมือคีย์ N Smart</p>
      )}
      {data && data.has_snapshot && data.snapshot_at && (
        <p className="text-sm">
          ข้อมูล ณ {fmt(data.snapshot_at)} · รวม {data.total} รายการ
        </p>
      )}
      {data?.has_snapshot && data.stale && (
        <p role="alert" className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          ข้อมูลเก่ากว่า 1 ชั่วโมง อาจไม่ตรงกับสถานะปัจจุบัน
        </p>
      )}
      {data?.has_snapshot && data.total === 0 && (
        <p className="text-sm text-[var(--text-muted)]">ไม่พบรายการที่ไม่ตรงกัน</p>
      )}

      {data?.items.length
        ? KINDS.map(({ kind, title, hint }) => {
            const rows = data.items.filter((r) => r.kind === kind);
            if (!rows.length) return null;
            return (
              <section key={kind} className="flex flex-col gap-2" aria-label={title}>
                <h2 className="font-semibold">
                  {title} ({rows.length})
                </h2>
                <p className="text-xs opacity-70">{hint}</p>
                <div className="hidden overflow-x-auto md:block" data-testid={`table-${kind}`}>
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr>
                        <th>BCM</th>
                        <th>เครื่อง</th>
                        <th>N Smart หน่วยงาน</th>
                        <th>N Smart ใบยืม</th>
                        <th>N Smart ยืมเมื่อ</th>
                        <th>สถานะในระบบนี้</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={`${r.kind}-${r.bcm_code}`}>
                          <td>
                            <BcmLink r={r} />
                          </td>
                          <td>{dash(r.equipment_name)}</td>
                          <td>{dash(r.nsmart_dept)}</td>
                          <td>{dash(r.nsmart_order)}</td>
                          <td>{dash(r.nsmart_borrowed_at)}</td>
                          <td>{mepState(r)}</td>
                          <td>
                            <Resolved r={r} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ul className="flex flex-col gap-2 md:hidden" data-testid={`cards-${kind}`}>
                  {rows.map((r) => (
                    <li key={`${r.kind}-${r.bcm_code}`} className="surface flex flex-col gap-1 rounded-xl border p-3 text-sm">
                      <div className="flex items-baseline justify-between gap-2">
                        <BcmLink r={r} />
                        <Resolved r={r} />
                      </div>
                      {r.equipment_name && <div>{r.equipment_name}</div>}
                      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                        <dt className="opacity-70">N Smart หน่วยงาน</dt>
                        <dd>{dash(r.nsmart_dept)}</dd>
                        <dt className="opacity-70">N Smart ใบยืม</dt>
                        <dd>{dash(r.nsmart_order)}</dd>
                        <dt className="opacity-70">N Smart ยืมเมื่อ</dt>
                        <dd>{dash(r.nsmart_borrowed_at)}</dd>
                        <dt className="opacity-70">ระบบนี้</dt>
                        <dd>{mepState(r)}</dd>
                      </dl>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })
        : null}
    </div>
  );
}
