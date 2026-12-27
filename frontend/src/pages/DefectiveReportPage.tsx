import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { MarkUsableAction } from "@/components/DefectiveStatusActions";
import { ListSkeleton } from "@/components/Skeleton";
import { canReactivateEquipment, useAuth } from "@/hooks/useAuth";
import { apiErrorMessage } from "@/services/api";
import { fetchDefective, type DefectiveRow } from "@/services/defectiveReport";
import { listCategories } from "@/services/masterData";

// D41: the list is read-only apart from "ใช้งานได้แล้ว" (status correction back to
// available_at_pool, audited, optional note). No repair/PM workflow, no new state, no HN.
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
const name = (r: DefectiveRow) => `${r.source_badge ? `[${r.source_badge}] ` : ""}${r.equipment_name}`;
const markedAt = (r: DefectiveRow) => r.marked_at ?? r.received_at;
const whoMarked = (r: DefectiveRow) => r.marked_by ?? r.receiver;
const brandModel = (r: DefectiveRow) => [r.brand, r.model].filter(Boolean).join(" ") || "-";

function BcmLink({ r }: { r: DefectiveRow }) {
  return (
    <Link to={`/equipment/${r.equipment_id}`} className="font-medium underline">
      {r.bcm_code ?? "-"}
    </Link>
  );
}

function HistoryLink({ r }: { r: DefectiveRow }) {
  return (
    <Link
      to={`/reports/defective/history?equipment_id=${r.equipment_id}`}
      className="text-xs underline"
      aria-label={`ประวัติเครื่อง ${r.bcm_code ?? r.equipment_name}`}
    >
      ประวัติ
    </Link>
  );
}

export function DefectiveReportPage() {
  const [categoryId, setCategoryId] = useState("");
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canClose = canReactivateEquipment(user);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["reports", "defective"] });
    void queryClient.invalidateQueries({ queryKey: ["equipment"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };
  const closeButton = (r: DefectiveRow) =>
    canClose ? (
      <MarkUsableAction equipmentId={r.equipment_id} label={`${r.bcm_code ?? ""} ${r.equipment_name}`.trim()} onDone={refresh} className="min-h-9 whitespace-nowrap rounded-lg border border-status-available px-3 py-1 text-xs font-medium text-status-available" />
    ) : null;
  const categories = useQuery({ queryKey: ["categories"], queryFn: listCategories });
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["reports", "defective", categoryId],
    queryFn: () => fetchDefective(categoryId),
  });

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-semibold">เครื่องชำรุด</h1>
        <Link to="/reports/defective/history" className="text-sm underline">
          ดูประวัติ
        </Link>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="ชนิดเครื่อง"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm"
        >
          <option value="">ทุกชนิด</option>
          {(categories.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {data && <p className="text-sm font-medium">รวม {data.total} เครื่อง</p>}
      </div>
      {isLoading && <ListSkeleton rows={5} rowClassName="h-9" label="กำลังโหลด..." />}
      {isError && <p className="text-sm text-red-600">{apiErrorMessage(error)}</p>}
      {data && data.total === 0 && <p className="text-sm text-[var(--text-muted)]">ไม่มีเครื่องชำรุด</p>}

      {data && data.total > 0 && (
        <>
          <div className="hidden overflow-x-auto md:block" data-testid="defective-table">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th>BCM</th>
                  <th>เครื่อง</th>
                  <th>ยี่ห้อ/รุ่น</th>
                  <th>วันที่เสีย</th>
                  <th>เหตุผล</th>
                  <th>Ward ที่คืน</th>
                  <th>Ward ที่เบิก</th>
                  <th>ผู้รับ</th>
                  <th>หมายเหตุ</th>
                  <th>ผ่านมา (วัน)</th>
                  <th>ประวัติ</th>
                  {canClose && <th>ปิดงานเสีย</th>}
                </tr>
              </thead>
              <tbody>
                {data.items.map((r) => (
                  <tr key={r.equipment_id}>
                    <td>
                      <BcmLink r={r} />
                    </td>
                    <td>
                      {name(r)}
                      {r.category && <div className="text-xs opacity-70">{r.category}</div>}
                    </td>
                    <td>{brandModel(r)}</td>
                    <td>{markedAt(r) ? fmt(markedAt(r) as string) : "-"}</td>
                    <td className="max-w-[16rem] break-words">{dash(r.defect_reason)}</td>
                    <td>{dash(r.receipt_ward)}</td>
                    <td>{dash(r.dispatch_ward)}</td>
                    <td>{dash(whoMarked(r))}</td>
                    <td>{dash(r.notes)}</td>
                    <td>{r.days_since ?? "-"}</td>
                    <td>
                      <HistoryLink r={r} />
                    </td>
                    {canClose && <td>{closeButton(r)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="flex flex-col gap-2 md:hidden" data-testid="defective-cards">
            {data.items.map((r) => (
              <li key={r.equipment_id} className="surface flex flex-col gap-1 rounded-xl border p-3 text-sm">
                <div className="flex items-baseline justify-between gap-2">
                  <BcmLink r={r} />
                  <span className="text-xs opacity-70">{r.days_since != null ? `${r.days_since} วันที่แล้ว` : "-"}</span>
                </div>
                <div>
                  {name(r)}
                  {r.category && <span className="opacity-70"> · {r.category}</span>}
                </div>
                <div className="opacity-70">{brandModel(r)}</div>
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  <dt className="opacity-70">วันที่เสีย</dt>
                  <dd>{markedAt(r) ? fmt(markedAt(r) as string) : "-"}</dd>
                  <dt className="opacity-70">เหตุผล</dt>
                  <dd className="break-words">{dash(r.defect_reason)}</dd>
                  <dt className="opacity-70">Ward ที่คืน</dt>
                  <dd>{dash(r.receipt_ward)}</dd>
                  <dt className="opacity-70">Ward ที่เบิก</dt>
                  <dd>{dash(r.dispatch_ward)}</dd>
                  <dt className="opacity-70">ผู้รับ</dt>
                  <dd>{dash(whoMarked(r))}</dd>
                  <dt className="opacity-70">หมายเหตุ</dt>
                  <dd className="break-words">{dash(r.notes)}</dd>
                </dl>
                <div className="mt-1">
                  <HistoryLink r={r} />
                </div>
                {canClose && <div className="mt-1">{closeButton(r)}</div>}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
