import { listAllActiveOutboxCount } from "./offlineStore";

// PR25E S6 (docs/design/PR25D_OFFLINE_OPERATION_PLAN.md 13.3): prompt-style
// PWA updates. A waiting service worker never reloads the page by itself; the
// operator applies it from the notice, and only when it is safe:
//   - no outbox op is pending / sending / held (on this device, any user), and
//   - no dispatch/receipt form is dirty, and
//   - the sync worker is not mid-send.
// Reloading discards nothing in IndexedDB, but an in-flight request or an
// unsaved form would be lost, so those block the apply.

export interface UpdateState {
  /** A new version is downloaded and waiting. */
  ready: boolean;
  /** The server told us this build's envelope is too old (CLIENT_TOO_OLD). */
  required: boolean;
}

let state: UpdateState = { ready: false, required: false };
let applyFn: (() => Promise<void>) | null = null;
const listeners = new Set<(s: UpdateState) => void>();
const dirtyForms = new Map<symbol, boolean>();

function emit(patch: Partial<UpdateState>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
}

export function getUpdateState(): UpdateState {
  return state;
}
export function subscribeUpdate(l: (s: UpdateState) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Called by the service-worker registration (pwa.ts) with the activate-and-reload function. */
export function setUpdateReady(apply: () => Promise<void>): void {
  applyFn = apply;
  emit({ ready: true });
}

/** Called by the sync worker on a `CLIENT_TOO_OLD` reply. The queue is untouched. */
export function markClientTooOld(): void {
  emit({ required: true });
}

/** Form guard: a dirty dispatch/receipt form blocks applying an update. */
export function registerFormDirty(token: symbol, dirty: boolean): () => void {
  if (dirty) dirtyForms.set(token, true);
  else dirtyForms.delete(token);
  return () => {
    dirtyForms.delete(token);
  };
}
export function hasDirtyForm(): boolean {
  return dirtyForms.size > 0;
}

export type UpdateBlock = "offline" | "form_dirty" | "ops_pending" | "sync_sending" | "storage_unreadable";

/** Why an update must wait right now, or null when it is safe to apply. */
export async function updateBlockReason(syncRunning: boolean): Promise<UpdateBlock | null> {
  if (hasDirtyForm()) return "form_dirty";
  if (syncRunning) return "sync_sending";
  // CLIENT_TOO_OLD: the queue can only drain AFTER the reload (IndexedDB
  // survives it), so pending rows must not block, or the device deadlocks.
  if (state.required) return null;
  try {
    if ((await listAllActiveOutboxCount()) > 0) return "ops_pending";
  } catch {
    // Cannot prove the queue is empty: do not reload.
    return "storage_unreadable";
  }
  return null;
}

/** Apply the waiting update if safe. Returns the blocking reason, or null if applied. */
export async function applyUpdateIfSafe(
  syncRunning: boolean | (() => boolean),
): Promise<UpdateBlock | null> {
  const running = () => (typeof syncRunning === "function" ? syncRunning() : syncRunning);
  const block = await updateBlockReason(running());
  if (block) return block;
  // The check above awaited IndexedDB; re-check the cheap synchronous guards
  // right before reloading so a send or edit that started meanwhile wins.
  if (running()) return "sync_sending";
  if (hasDirtyForm()) return "form_dirty";
  if (applyFn) await applyFn();
  else window.location.reload(); // CLIENT_TOO_OLD with no waiting worker: plain reload
  return null;
}

/**
 * Explicit operator refresh (top-bar button): activate the waiting worker (if
 * any, via updateSW) or reload. Only the page reloads -- the IndexedDB outbox
 * and caches are never cleared, so queued ops survive.
 */
export async function applyUpdateNow(reload: () => void = () => window.location.reload()): Promise<void> {
  if (applyFn) {
    await applyFn();
    return;
  }
  reload();
}

// Owner request 2026-12-02: a waiting update is also applied automatically,
// but only at a safe moment (never mid-entry), and the operator can force it.

/** Auto-apply attempt: only when a new version is waiting and applyUpdateIfSafe allows. */
export async function autoApplyIfSafe(syncRunning: () => boolean): Promise<boolean> {
  if (!state.ready && !state.required) return false;
  return (await applyUpdateIfSafe(syncRunning)) === null;
}

/** Number of unsent outbox ops; Infinity when storage cannot be read (treated as "unsent"). */
export async function unsentOpsCount(): Promise<number> {
  try {
    return await listAllActiveOutboxCount();
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

const APP_SHELL_CACHE_PREFIX = "workbox-precache";

/** Delete only the app-shell (precache) Cache Storage entries. Never touches IndexedDB. */
export async function clearAppShellCaches(): Promise<void> {
  if (typeof caches === "undefined") return;
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k.startsWith(APP_SHELL_CACHE_PREFIX)).map((k) => caches.delete(k)));
}

/**
 * Force the update even when no waiting worker was detected: skipWaiting,
 * unregister the service worker, delete app-shell caches, reload. IndexedDB
 * (outbox, journal, device identity, auth) is NOT touched. Blocks on a dirty
 * form or an in-flight send; unsent ops are kept (the caller confirms first).
 */
export async function forceUpdateApp(
  syncRunning: boolean,
  reload: () => void = () => window.location.reload(),
): Promise<UpdateBlock | null> {
  if (hasDirtyForm()) return "form_dirty";
  if (syncRunning) return "sync_sending";
  // Never strand the device without an app: the server must answer first.
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "offline";
  try {
    const res = await fetch("/api/v1/health", { cache: "no-store" });
    if (!res.ok) return "offline";
  } catch {
    return "offline";
  }
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
    for (const r of regs) {
      r.waiting?.postMessage({ type: "SKIP_WAITING" });
      await r.unregister().catch(() => undefined);
    }
  } catch {
    // continue: cache deletion + reload still help
  }
  try {
    await clearAppShellCaches();
  } catch {
    // best effort
  }
  if (hasDirtyForm()) return "form_dirty";
  reload();
  return null;
}

/** Test hook. */
export function resetAppUpdate(): void {
  state = { ready: false, required: false };
  applyFn = null;
  dirtyForms.clear();
}
