import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";

import { STATUS_LABELS } from "@/components/StatusBadge";
import { fetchCategoryBreakdown, type DashboardSource } from "@/services/dashboard";
import type { EquipmentStatus } from "@/types";

// Drill-down from a dashboard stat card: per-category counts for one status
// (or "all") and one ownership filter, using the same counting rules as the
// card (backend/app/services/dashboard_service.py::_count_filters). Rows link
// to the Search page (/equipment) via its existing status/source/category_id
// query params.
const OWNERSHIP_LABELS: Record<DashboardSource, string> = {
  all: "ทั้งหมด",
  pool: "Pool",
  demo: "Demo",
  loan: "ยืม",
};

function parseOwnership(value: string | null): DashboardSource {
  return value === "pool" || value === "demo" || value === "loan" ? value : "all";
}

function parseStatus(value: string | null): EquipmentStatus | "all" {
  return value && value in STATUS_LABELS ? (value as EquipmentStatus) : "all";
}

export function DashboardBreakdownPage() {
  const [params] = useSearchParams();
  const status = parseStatus(params.get("status"));
  const ownership = parseOwnership(params.get("ownership"));
  const statusLabel = status === "all" ? "ทั้งหมด" : STATUS_LABELS[status];
  const title = `${statusLabel} · ${OWNERSHIP_LABELS[ownership]}`;

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["dashboard", "category-breakdown", status, ownership],
    queryFn: () => fetchCategoryBreakdown(status, ownership),
  });

  const rowLink = (categoryId: string) => {
    const q = new URLSearchParams({ category_id: categoryId });
    if (status !== "all") q.set("status", status);
    if (ownership !== "all") q.set("source", ownership);
    return `/equipment?${q.toString()}`;
  };

  return (
    <div className="flex flex-col gap-4">
      <Link to="/" className="inline-flex min-h-[44px] items-center text-sm font-medium text-status-borrowed">
        ← กลับไปภาพรวมระบบ
      </Link>
      <h1 className="text-lg font-semibold">{title}</h1>

      {isLoading && <p className="text-sm text-[var(--text-muted)]">กำลังโหลด...</p>}
      {isError && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-status-repair">ไม่สามารถโหลดข้อมูลได้</p>
          <button
            type="button"
            onClick={() => refetch()}
            className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium"
          >
            ลองใหม่
          </button>
        </div>
      )}

      {data && (
        <div className="flex w-full max-w-xl flex-col gap-4">
          <div className="surface flex items-center justify-between rounded-xl border px-3 py-2">
            <span className="text-sm text-[var(--text-muted)]">รวม</span>
            <span className="text-2xl font-semibold" data-testid="breakdown-total">
              {data.total.toLocaleString()}
            </span>
          </div>
          {data.items.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">ไม่มีเครื่องในเงื่อนไขนี้</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {data.items.map((item) => {
                const name = item.category_name ?? "ไม่ระบุชนิดเครื่อง";
                const body = (
                  <>
                    <span className="min-w-0 flex-1 break-words text-sm font-medium">{name}</span>
                    <span className="text-lg font-semibold">{item.count.toLocaleString()}</span>
                  </>
                );
                return (
                  <li key={item.category_id ?? "none"}>
                    {item.category_id ? (
                      <Link
                        to={rowLink(item.category_id)}
                        className="surface flex min-h-[44px] md:min-h-[40px] cursor-pointer items-center gap-3 rounded-xl border px-3 py-1.5 transition hover:border-status-borrowed hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-status-borrowed"
                      >
                        {body}
                      </Link>
                    ) : (
                      <div className="surface flex min-h-[44px] md:min-h-[40px] items-center gap-3 rounded-xl border px-3 py-1.5">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
