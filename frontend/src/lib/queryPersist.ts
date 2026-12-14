import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import type { Query } from "@tanstack/react-query";

// Persisted React Query cache: show last-known list data instantly on open and
// refetch in the background (no loading screens). Safety rules:
//  - ALLOWLIST by queryKey: only list/search/reference queries persist. Anything
//    not named here (users, me, export-keys, print-data, standby-text, detail
//    and transaction queries, admin/system queries) is never written to disk.
//  - Defence in depth: a query whose data has an `hn` key anywhere is dropped.
//  - Wiped on logout (authStore.wipeCachedData -> clearPersistedQueryCache).
export const PERSIST_KEY = "mep-rq-cache";
export const PERSIST_MAX_AGE_MS = 24 * 60 * 60_000;
export const PERSIST_BUSTER =
  typeof __APP_VERSION__ === "string" && __APP_VERSION__
    ? __APP_VERSION__
    : "dev";

const TOP_LEVEL = new Set([
  "wards",
  "categories",
  "departments",
  "dashboard",
  "monitor-events",
  "monitor-count",
  "standby-summary",
  "standby-line-wards",
  "active-borrows",
]);
const REPORT_KINDS = new Set(["trend", "outstanding", "defective"]);

function containsHn(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some((v) => containsHn(v, depth + 1));
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k.toLowerCase() === "hn" || containsHn(v, depth + 1)) return true;
  }
  return false;
}

export function isPersistableKey(key: readonly unknown[]): boolean {
  const [head, second] = key;
  if (typeof head !== "string") return false;
  if (TOP_LEVEL.has(head)) return true;
  if (head === "equipment") return second === "search";
  if (head === "reports")
    return typeof second === "string" && REPORT_KINDS.has(second);
  return false;
}

export function shouldPersistQuery(
  query: Pick<Query, "queryKey" | "state">,
): boolean {
  return (
    query.state.status === "success" &&
    isPersistableKey(query.queryKey) &&
    !containsHn(query.state.data)
  );
}

function safeStorage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

export const queryPersister = createSyncStoragePersister({
  storage: safeStorage(),
  key: PERSIST_KEY,
  throttleTime: 1000,
});

export const persistOptions = {
  persister: queryPersister,
  maxAge: PERSIST_MAX_AGE_MS,
  buster: PERSIST_BUSTER,
  dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
};

/** Remove the persisted cache from storage (logout). Never throws. */
export function clearPersistedQueryCache(): void {
  try {
    queryPersister.removeClient();
  } catch {
    /* ignore */
  }
  try {
    safeStorage()?.removeItem(PERSIST_KEY);
  } catch {
    /* ignore */
  }
}
