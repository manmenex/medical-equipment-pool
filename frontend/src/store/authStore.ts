import { create } from "zustand";
import { persist } from "zustand/middleware";

import { queryClient } from "@/lib/queryClient";
import { clearPersistedQueryCache } from "@/lib/queryPersist";
import { DEFAULT_DEVICE_FONT, applyDeviceFont, clearDeviceFont } from "@/lib/deviceFont";
import { applyPreferences, cachePreferences } from "@/lib/theme";
import { clearLatestJobLocal } from "@/lib/latestJobLocal";
import { wipeOnLogout } from "@/offline/offlineStore";
import type { UserProfile } from "@/types";

interface AuthState {
  accessToken: string | null;
  user: UserProfile | null;
  /**
   * D63: when this session ran out (ms). The same user may keep keying dispatches and
   * receipts on this device, in offline mode, for EXPIRED_WORK_MS. Null in a live session.
   */
  sessionExpiredAt: number | null;
  /** Ends the session but keeps the user working offline (D63); else a normal logout. */
  expireSession: () => void;
  setAccessToken: (token: string | null) => void;
  setUser: (user: UserProfile | null) => void;
  logout: () => void;
}

/**
 * The Cache Storage name used by the retired Workbox runtime rule
 * (vite.config.ts, removed in PR25E S4). Matched EXACTLY: a substring match
 * ("api") would also delete unrelated caches such as the precache.
 */
export const LEGACY_API_CACHE_NAME = "mep-api-cache";

const STORAGE_NAME = "mep-auth";
export const EXPIRED_WORK_MS = 24 * 60 * 60 * 1000;
const OFFLINE_ENTRY_ROLES = new Set(["administrator", "equipment_pool_staff"]);

/** True while an expired session may still be used for offline entry. */
export function canWorkExpired(expiredAt: number | null, now = Date.now()): boolean {
  // A clock set back before the expiry must not extend it.
  return expiredAt !== null && now >= expiredAt && now - expiredAt < EXPIRED_WORK_MS;
}

/** The user id in an access token, or null when it cannot be read (display/guard only). */
function tokenUserId(token: string): string | null {
  try {
    const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const sub = (JSON.parse(atob(b64)) as { sub?: unknown }).sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}

/** Another tab may have signed out since: then this browser's stored session is gone. */
function storedUserId(): string | null {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_NAME) ?? "null") as { state?: { user?: { id?: string } | null } } | null;
    return raw?.state?.user?.id ?? null;
  } catch {
    return null;
  }
}

/** Delete the retired API runtime cache by exact name. Never rejects. */
export async function deleteLegacyApiCache(): Promise<void> {
  try {
    if (typeof caches === "undefined") return;
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k === LEGACY_API_CACHE_NAME).map((k) => caches.delete(k)));
  } catch {
    /* ignore */
  }
}

// Logout wipes cached server data: React Query, the IndexedDB reference
// snapshot and the legacy API cache. Best effort; never blocks logout, but the
// returned promise lets the next login wait until the wipe has finished so a
// fast re-login cannot have its fresh snapshot wiped (PR25E S4, S2 review note).
async function wipeCachedData(): Promise<void> {
  try {
    queryClient.clear();
    clearPersistedQueryCache();
  } catch {
    /* ignore */
  }
  // PR25E S2: clear the IndexedDB reference snapshot; unsynced outbox/journal
  // rows and device identity are deliberately kept (design 8.2).
  await wipeOnLogout().catch(() => undefined);
  await deleteLegacyApiCache();
}

let pendingWipe: Promise<void> = Promise.resolve();

/** Resolves when the most recent logout wipe has finished (immediately if none). */
export function whenLogoutWipeDone(): Promise<void> {
  return pendingWipe;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      accessToken: null,
      sessionExpiredAt: null,
      user: null,
      setAccessToken: (token) => {
        const { user, sessionExpiredAt } = get();
        // Signing in over an expired session: unless it is provably the same user, the
        // previous user's cached data goes first, exactly like a logout. Their queued
        // entries stay locked to them and are never sent under the new user.
        if (token && sessionExpiredAt !== null && (!user || tokenUserId(token) !== String(user.id))) get().logout();
        set({ accessToken: token, sessionExpiredAt: null });
      },
      expireSession: () => {
        const { user, accessToken, sessionExpiredAt } = get();
        if (sessionExpiredAt !== null) return;
        if (
          !user ||
          !accessToken ||
          user.must_change_password ||
          !OFFLINE_ENTRY_ROLES.has(user.role) ||
          storedUserId() !== user.id
        ) {
          get().logout();
          return;
        }
        set({ sessionExpiredAt: Date.now() });
      },
      setUser: (user) => set({ user }),
      logout: () => {
        set({ accessToken: null, user: null, sessionExpiredAt: null });
        // The theme belongs to the account: don't leave it for the next login.
        cachePreferences(null);
        applyPreferences(null);
        // So is the font: a shared workstation must not keep the last user's choice.
        clearDeviceFont();
        clearLatestJobLocal();
        applyDeviceFont({ ...DEFAULT_DEVICE_FONT });
        pendingWipe = wipeCachedData();
      },
    }),
    { name: STORAGE_NAME }
  )
);
