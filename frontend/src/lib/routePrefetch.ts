import { queryClient } from "@/lib/queryClient";
import { fetchSummary } from "@/services/dashboard";
import { searchEquipment } from "@/services/equipment";
import { listCategories, listWards } from "@/services/masterData";

// Warm a route's lazy chunk on nav hover/focus/touchstart. The import()
// specifiers match App.tsx's lazy() calls, so the chunk is shared.
const loaders: Record<string, () => Promise<unknown>> = {
  "/": () => import("@/pages/DashboardPage"),
  "/equipment": () => import("@/pages/EquipmentListPage"),
  "/reports": () => import("@/pages/ReportsPage"),
  "/borrow": () => import("@/pages/BorrowPage"),
  "/return": () => import("@/pages/ReturnPage"),
  "/monitor": () => import("@/pages/MonitorPage"),
  "/standby-summary": () => import("@/pages/StandbySummaryPage"),
  "/settings": () => import("@/pages/SettingsPage"),
};

// Data prefetch with the exact keys/defaults the pages use (unfiltered view).
// Skipped when the cache already holds fresh data; failures are ignored.
const dataLoaders: Record<string, () => Promise<unknown>[]> = {
  "/": () => [
    queryClient.prefetchQuery({
      queryKey: ["dashboard", "summary", "all"],
      queryFn: () => fetchSummary("all"),
    }),
  ],
  "/equipment": () => [
    queryClient.prefetchInfiniteQuery({
      queryKey: ["equipment", "search", "", "", "", "", false],
      queryFn: ({ pageParam }) =>
        searchEquipment({ cursor: pageParam, limit: 50 }),
      initialPageParam: null as string | null,
      staleTime: 30_000,
    }),
    queryClient.prefetchQuery({
      queryKey: ["categories"],
      queryFn: listCategories,
    }),
  ],
  "/monitor": () => [
    queryClient.prefetchQuery({ queryKey: ["wards"], queryFn: listWards }),
  ],
};

const started = new Set<string>();

export function prefetchRoute(path: string): void {
  const load = loaders[path];
  if (!load) return;
  // Data refetches (cheap, staleTime-guarded) on every hover; the chunk loads once.
  try {
    for (const p of dataLoaders[path]?.() ?? []) p.catch(() => undefined);
  } catch {
    /* prefetch is best effort */
  }
  if (started.has(path)) return;
  started.add(path);
  load().catch(() => started.delete(path));
}

export function prefetchProps(path: string) {
  const go = () => prefetchRoute(path);
  return { onMouseEnter: go, onFocus: go, onTouchStart: go };
}
