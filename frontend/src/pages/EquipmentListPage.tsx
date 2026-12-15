import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ListSkeleton } from "@/components/Skeleton";
import { UpdatingHint } from "@/components/UpdatingHint";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { SourceBadge, SOURCE_FILTER_LABELS } from "@/components/SourceBadge";
import { StatusBadge } from "@/components/StatusBadge";
import { useDebounce } from "@/hooks/useDebounce";
import { searchEquipment } from "@/services/equipment";
import { listCategories } from "@/services/masterData";
import type { Equipment, EquipmentSource, EquipmentStatus } from "@/types";

const STATUS_OPTIONS: { value: EquipmentStatus | ""; label: string }[] = [
  { value: "", label: "ทุกสถานะ" },
  { value: "available_at_pool", label: "พร้อมใช้งาน" },
  { value: "issued_to_ward", label: "จ่ายให้ Ward แล้ว" },
  { value: "unavailable_defective", label: "ไม่พร้อมใช้งาน" },
  { value: "decommissioned", label: "ปลดระวางถาวร" },
];

const SOURCE_OPTIONS: { value: EquipmentSource | ""; label: string }[] = [
  { value: "", label: "ทุกประเภท" },
  { value: "pool", label: SOURCE_FILTER_LABELS.pool },
  { value: "demo", label: SOURCE_FILTER_LABELS.demo },
  { value: "loan", label: SOURCE_FILTER_LABELS.loan },
];

const PAGE_SIZE = 50;

function relativeRead(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (Number.isNaN(min)) return "";
  if (min < 1) return "เมื่อสักครู่";
  if (min < 60) return `${min} นาทีที่แล้ว`;
  if (min < 1440) return `${Math.floor(min / 60)} ชม.ที่แล้ว`;
  return `${Math.floor(min / 1440)} วันที่แล้ว`;
}

// D61: display only; never changes anything. Pool devices only.
function NsmartBadge({ eq }: { eq: Equipment }) {
  if ((eq.equipment_source ?? "pool") !== "pool") return null;
  const l = eq.nsmart_loan;
  const unknown = !l || l.current === false || !l.state;
  const text = unknown
    ? "N Smart: ไม่ทราบ"
    : l.state === "returned"
      ? "N Smart: คืนแล้ว"
      : `N Smart: ยืมค้าง${l.slip_no ? ` · ใบ ${l.slip_no}` : ""}${l.department ? ` · แผนก ${l.department}` : ""}`;
  return (
    <div className="text-xs text-[var(--text-muted)]" data-testid="nsmart-badge">
      {text}
      {l ? ` · ${relativeRead(l.read_at)}` : ""}
    </div>
  );
}

export function EquipmentListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [q, setQ] = useState(searchParams.get("q") ?? "");
  const status = (searchParams.get("status") as EquipmentStatus | null) ?? "";
  const source = (searchParams.get("source") as EquipmentSource | null) ?? "";
  const categoryId = searchParams.get("category_id") ?? "";
  const categories = useQuery({ queryKey: ["categories"], queryFn: listCategories, staleTime: 5 * 60_000 });
  const includeReturned = searchParams.get("include_returned") === "true";
  const nsmartMismatch = searchParams.get("nsmart_mismatch") === "true";
  const debouncedQ = useDebounce(q, 250);

  const query = useInfiniteQuery({
    queryKey: ["equipment", "search", debouncedQ, status, source, categoryId, includeReturned, nsmartMismatch],
    queryFn: ({ pageParam }) =>
      searchEquipment({
        q: debouncedQ || undefined,
        status: status || undefined,
        source: source || undefined,
        category_id: categoryId || undefined,
        include_returned: includeReturned || undefined,
        nsmart_mismatch: nsmartMismatch || undefined,
        cursor: pageParam,
        limit: PAGE_SIZE,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
  const [visible, setVisible] = useState(PAGE_SIZE);
  const filterKey = [debouncedQ, status, source, categoryId, includeReturned, nsmartMismatch].join("|");
  useEffect(() => setVisible(PAGE_SIZE), [filterKey]);

  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const total = query.data?.pages[0]?.total ?? 0;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && items.length < visible) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, items.length, visible]);
  const shown = items.slice(0, visible);
  const canShowMore = items.length > visible || Boolean(hasNextPage);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold">ค้นหาเครื่องมือ</h1>
      <div className="flex flex-col gap-2">
        <input
          type="search"
          aria-label="ค้นหาเครื่องมือ"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="ค้นหา: ชื่อเครื่อง / เลขครุภัณฑ์ / Serial / QR"
          className="w-full min-w-0 rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 outline-none focus:border-status-borrowed"
        />
        <div className="flex flex-wrap items-center gap-2">
        <select
          value={status}
          onChange={(e) => {
            const next = new URLSearchParams(searchParams);
            if (e.target.value) next.set("status", e.target.value);
            else next.delete("status");
            setSearchParams(next);
          }}
          className="rounded-lg border border-[var(--border)] bg-transparent px-3 py-2"
        >
          {STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <select
          aria-label="ประเภทเครื่อง"
          value={source}
          onChange={(e) => {
            const next = new URLSearchParams(searchParams);
            if (e.target.value) next.set("source", e.target.value);
            else next.delete("source");
            setSearchParams(next);
          }}
          className="rounded-lg border border-[var(--border)] bg-transparent px-3 py-2"
        >
          {SOURCE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <select
          aria-label="ชนิดเครื่อง"
          value={categoryId}
          onChange={(e) => {
            const next = new URLSearchParams(searchParams);
            if (e.target.value) next.set("category_id", e.target.value);
            else next.delete("category_id");
            setSearchParams(next);
          }}
          className="rounded-lg border border-[var(--border)] bg-transparent px-3 py-2"
        >
          <option value="">ทุกชนิด</option>
          {(categories.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={includeReturned}
            onChange={(e) => {
              const next = new URLSearchParams(searchParams);
              if (e.target.checked) next.set("include_returned", "true");
              else next.delete("include_returned");
              setSearchParams(next);
            }}
          />
          แสดงที่คืนผู้ให้ยืมแล้ว
        </label>
        <label className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={nsmartMismatch}
            onChange={(e) => {
              const next = new URLSearchParams(searchParams);
              if (e.target.checked) next.set("nsmart_mismatch", "true");
              else next.delete("nsmart_mismatch");
              setSearchParams(next);
            }}
          />
          ไม่ตรงกับระบบ
        </label>
        </div>
      </div>

      <div className="text-sm text-[var(--text-muted)]">พบ {total.toLocaleString()} รายการ</div>

      <div className="surface divide-y rounded-xl border">
        {shown.map((eq) => (
          <Link
            key={eq.id}
            to={`/equipment/${eq.id}`}
            className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-black/5 dark:hover:bg-white/5"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2 truncate font-medium">
                {eq.equipment_name}
                <SourceBadge source={eq.equipment_source} />
              </div>
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm text-[var(--text-muted)]">
                {eq.bcm_code && (
                  <span className="font-semibold text-[var(--text)]">รหัส {eq.bcm_code}</span>
                )}
                {eq.asset_number && <span>{eq.asset_number}</span>}
                {eq.serial_number && <span>SN {eq.serial_number}</span>}
              </div>
              <NsmartBadge eq={eq} />
              {eq.returned_to_owner_at && (
                <div className="text-xs text-[var(--text-muted)]">คืนผู้ให้ยืมแล้ว</div>
              )}
            </div>
            <StatusBadge status={eq.status} />
          </Link>
        ))}
        {query.isLoading && <ListSkeleton rows={8} rowClassName="h-14" />}
        <UpdatingHint active={query.isFetching && !query.isFetchingNextPage && !query.isLoading} />
        {items.length === 0 && !query.isLoading && (
          <div className="px-4 py-8 text-center text-sm text-[var(--text-muted)]">ไม่พบเครื่องมือที่ค้นหา</div>
        )}
      </div>

      {canShowMore && (
        <button
          onClick={() => setVisible((v) => v + PAGE_SIZE)}
          disabled={isFetchingNextPage}
          className="rounded-lg border border-[var(--border)] py-2 text-sm font-medium disabled:opacity-60"
        >
          {isFetchingNextPage ? "กำลังโหลด..." : "แสดงเพิ่ม"}
        </button>
      )}
    </div>
  );
}
