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
export function tokenUserId(token: string): string | null {
  try {
    const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const sub = (JSON.parse(atob(b64)) as { sub?: unknown }).sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}

/** This browser's stored session: another tab may have changed it since. */
function storedSession(): { userId: string | null; expiredAt: number | null } {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_NAME) ?? "null") as {
      state?: { accessToken?: string | null; user?: { id?: string } | null; sessionExpiredAt?: number | null };
    } | null;
    // Just after a sign-in the token is stored before the profile: read the user from it.
    const token = raw?.state?.accessToken;
    return { userId: raw?.state?.user?.id ?? (token ? tokenUserId(token) : null), expiredAt: raw?.state?.sessionExpiredAt ?? null };
  } catch {
    return { userId: null, expiredAt: null };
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
        // Signing in over another user's session, live or expired: the previous user's
        // profile and cached data go first, exactly like a logout. Their queued entries
        // stay locked to them and are never sent under the new user. Over an expired
        // session, a token whose user cannot be read counts as another user.
        const tokenUser = token ? tokenUserId(token) : null;
        const sameUser = !!user && tokenUser === String(user.id);
        if (token && !sameUser && (sessionExpiredAt !== null || (user && tokenUser !== null))) get().logout();
        set({ accessToken: token, sessionExpiredAt: null });
      },
      expireSession: () => {
        const { user, accessToken, sessionExpiredAt } = get();
        if (sessionExpiredAt !== null) return;
        const stored = storedSession();
        if (
          !user ||
          !accessToken ||
          user.must_change_password ||
          !OFFLINE_ENTRY_ROLES.has(user.role) ||
          stored.userId !== user.id
        ) {
          get().logout();
          return;
        }
        // Expired in another tab earlier: the 24 hours run from then.
        set({ sessionExpiredAt: Math.min(stored.expiredAt ?? Infinity, Date.now()) });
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

/**
 * Follow the browser's other tabs: a sign-out there ends the session here too, and a fresh
 * sign-in by the same user ends the expired state. The stored session is adopted, never
 * overwritten. When another user has signed in, the page reloads: a form left open here
 * (and an HN typed into it) must not continue under the new user.
 */
export function followOtherTabs(reload: () => void = () => window.location.reload()): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_NAME && e.key !== null) return;
    const before = useAuthStore.getState().user?.id ?? null;
    const after = storedSession().userId;
    if (before !== null && after !== null && after !== before) {
      reload();
      return;
    }
    if (after !== before) queryClient.clear();
    if (e.newValue === null) useAuthStore.setState({ accessToken: null, user: null, sessionExpiredAt: null });
    else void useAuthStore.persist.rehydrate();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
