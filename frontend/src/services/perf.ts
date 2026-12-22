import { api } from "@/services/api";

export interface RoutePerf {
  method: string;
  route: string;
  count: number;
  p50_ms: number;
  p95_ms: number;
  max_ms: number;
  db_queries_avg: number;
  db_ms_avg: number;
}

export interface PerfReport {
  window: number;
  slow_threshold_ms: number;
  started_at: number;
  routes: RoutePerf[];
}

export async function fetchPerf(): Promise<PerfReport> {
  const resp = await api.get<PerfReport>("/admin/perf");
  return resp.data;
}

export interface NavTiming {
  ttfb: number;
  domInteractive: number;
  domContentLoaded: number;
  load: number | null;
  transferSize: number | null;
}

/** Navigation Timing of this device's page load (ms from navigation start). */
export function readNavigationTiming(): NavTiming | null {
  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (!nav) return null;
    return {
      ttfb: nav.responseStart,
      domInteractive: nav.domInteractive,
      domContentLoaded: nav.domContentLoadedEventEnd,
      load: nav.loadEventEnd > 0 ? nav.loadEventEnd : null,
      transferSize: nav.transferSize > 0 ? nav.transferSize : null,
    };
  } catch {
    return null;
  }
}
