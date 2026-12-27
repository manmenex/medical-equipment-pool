import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { ListSkeleton } from "@/components/Skeleton";
import { apiErrorMessage } from "@/services/api";
import { fetchDefectiveHistory, type DefectiveHistoryRow } from "@/services/defectiveReport";
import { listCategories } from "@/services/masterData";

// Read-only history of defective episodes. Built from existing status history and
// receipts: no repair/PM tracking, no new state, no HN.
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
const name = (r: DefectiveHistoryRow) => `${r.source_badge ? `[${r.source_badge}] ` : ""}${r.equipment_name}`;
const brandModel = (r: DefectiveHistoryRow) => [r.brand, r.model].filter(Boolean).join(" ") || "-";
const startedAt = (r: DefectiveHistoryRow) => (r.defect_started_at ? fmt(r.defect_started_at) : "-");

export function durationText(r: DefectiveHistoryRow): string {
  if (r.duration_days == null) return "-";
  return r.duration_days < 1 ? "น้อยกว่า 1 วัน" : `${r.duration_days} วัน`;
}

export function endedText(r: DefectiveHistoryRow): string {
  if (r.end_kind === "ongoing") return "ยังชำรุดอยู่";
  if (r.end_kind === "usable") return r.ended_at ? `ใช้งานได้แล้ว ${fmt(r.ended_at)}` : "ใช้งานได้แล้ว";
  if (r.end_kind === "decommissioned") return r.ended_at ? `จำหน่ายออก ${fmt(r.ended_at)}` : "จำหน่ายออก";
  if (r.end_kind === "dispatched") return r.ended_at ? `เบิกออกขณะชำรุด ${fmt(r.ended_at)}` : "เบิกออกขณะชำรุด";
  return "-";
}

const sourceText = (r: DefectiveHistoryRow) =>
  r.defect_source === "receipt" ? "คืนเครื่อง" : r.defect_source === "manual" ? "แจ้งเสีย" : "-";

function BcmLink({ r }: { r: DefectiveHistoryRow }) {
  return (
    <Link to={`/equipment/${r.equipment_id}`} className="font-medium underline">
      {r.bcm_code ?? "-"}
    </Link>
  );
}

function DeviceHistoryLink({ r }: { r: DefectiveHistoryRow }) {
  return (
    <Link
      to={`/reports/defective/history?equipment_id=${r.equipment_id}`}
      className="text-xs underline"
      aria-label={`ประวัติเครื่อง ${r.bcm_code ?? r.equipment_name}`}
    >
      ประวัติเครื่องนี้
    </Link>
  );
}

export function DefectiveHistoryPage() {
  const [params] = useSearchParams();
  const equipmentId = params.get("equipment_id") ?? "";
  const [categoryId, setCategoryId] = useState("");
  const [bcm, setBcm] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const rangeInvalid = !!dateFrom && !!dateTo && dateFrom > dateTo;
  const categories = useQuery({ queryKey: ["categories"], queryFn: listCategories });
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["reports", "defective", "history", { equipmentId, categoryId, bcm, dateFrom, dateTo }],
    queryFn: () => fetchDefectiveHistory({ equipmentId, categoryId, bcm: bcm.trim(), dateFrom, dateTo }),
    enabled: !rangeInvalid,
  });
  const field = "rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm";

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-semibold">ประวัติเครื่องชำรุด</h1>
        <Link to="/reports/defective" className="text-sm underline">
          กลับไปเครื่องชำรุด
        </Link>
      </div>
      {equipmentId && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span>แสดงเฉพาะเครื่องนี้</span>
          <Link to="/reports/defective/history" className="underline">
            ดูทุกเครื่อง
          </Link>
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <select aria-label="ชนิดเครื่อง" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={field}>
          <option value="">ทุกชนิด</option>
          {(categories.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <input
          aria-label="ค้นหา BCM"
          placeholder="ค้นหา BCM"
          value={bcm}
          onChange={(e) => setBcm(e.target.value)}
          className={field}
        />
        <label className="flex flex-col text-xs">
          ตั้งแต่วันที่
          <input type="date" aria-label="ตั้งแต่วันที่" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className={field} />
        </label>
        <label className="flex flex-col text-xs">
          ถึงวันที่
          <input type="date" aria-label="ถึงวันที่" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className={field} />
        </label>
        {data && <p className="text-sm font-medium">รวม {data.total} รายการ</p>}
      </div>
      {rangeInvalid && <p className="text-sm text-red-600">วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด</p>}
      {isLoading && !rangeInvalid && <ListSkeleton rows={5} rowClassName="h-9" label="กำลังโหลด..." />}
      {isError && <p className="text-sm text-red-600">{apiErrorMessage(error)}</p>}
      {data && data.total === 0 && <p className="text-sm text-[var(--text-muted)]">ไม่มีประวัติเครื่องชำรุด</p>}

      {data && data.total > 0 && (
        <>
          <div className="hidden overflow-x-auto md:block" data-testid="defective-history-table">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th>BCM</th>
                  <th>เครื่อง</th>
                  <th>วันที่เสีย</th>
                  <th>ที่มา</th>
                  <th>เหตุผล</th>
                  <th>ผู้บันทึก</th>
                  <th>Ward ที่คืน</th>
                  <th>สิ้นสุด</th>
                  <th>วิธีแก้ไข</th>
                  <th>ผู้ปิดงาน</th>
                  <th>ระยะเวลา</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((r, i) => (
                  <tr key={`${r.equipment_id}-${i}`}>
                    <td>
                      <BcmLink r={r} />
                      <div>
                        <DeviceHistoryLink r={r} />
                      </div>
                    </td>
                    <td>
                      {name(r)}
                      {r.category && <div className="text-xs opacity-70">{r.category}</div>}
                      <div className="text-xs opacity-70">{brandModel(r)}</div>
                    </td>
                    <td>{startedAt(r)}</td>
                    <td>{sourceText(r)}</td>
                    <td className="max-w-[14rem] break-words">{dash(r.defect_reason)}</td>
                    <td>{dash(r.marked_by)}</td>
                    <td>{dash(r.receipt_ward)}</td>
                    <td className={r.ongoing ? "font-medium text-status-defective" : undefined}>{endedText(r)}</td>
                    <td className="max-w-[14rem] break-words">{dash(r.fix_note)}</td>
                    <td>{dash(r.ended_by)}</td>
                    <td>{durationText(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="flex flex-col gap-2 md:hidden" data-testid="defective-history-cards">
            {data.items.map((r, i) => (
              <li key={`${r.equipment_id}-${i}`} className="surface flex flex-col gap-1 rounded-xl border p-3 text-sm">
                <div className="flex items-baseline justify-between gap-2">
                  <BcmLink r={r} />
                  <span className="text-xs opacity-70">{durationText(r)}</span>
                </div>
                <div>
                  {name(r)}
                  {r.category && <span className="opacity-70"> · {r.category}</span>}
                </div>
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  <dt className="opacity-70">วันที่เสีย</dt>
                  <dd>{startedAt(r)}</dd>
                  <dt className="opacity-70">ที่มา</dt>
                  <dd>{sourceText(r)}</dd>
                  <dt className="opacity-70">เหตุผล</dt>
                  <dd className="break-words">{dash(r.defect_reason)}</dd>
                  <dt className="opacity-70">ผู้บันทึก</dt>
                  <dd>{dash(r.marked_by)}</dd>
                  <dt className="opacity-70">Ward ที่คืน</dt>
                  <dd>{dash(r.receipt_ward)}</dd>
                  <dt className="opacity-70">สิ้นสุด</dt>
                  <dd>{endedText(r)}</dd>
                  <dt className="opacity-70">วิธีแก้ไข</dt>
                  <dd className="break-words">{dash(r.fix_note)}</dd>
                  <dt className="opacity-70">ผู้ปิดงาน</dt>
                  <dd>{dash(r.ended_by)}</dd>
                </dl>
                <div className="mt-1">
                  <DeviceHistoryLink r={r} />
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
