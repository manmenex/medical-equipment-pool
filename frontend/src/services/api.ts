import axios, { AxiosError } from "axios";

import { captureFromResponseHeaders } from "@/offline/serverTime";
import { isUnreachableError, setMarkedOffline } from "@/services/connectivity";
import { tokenUserId, useAuthStore } from "@/store/authStore";
import type { ApiError } from "@/types";

export const api = axios.create({
  baseURL: "/api/v1",
  withCredentials: true,
});

// Without a limit a stalled connection (as opposed to a refused one) spins forever
// and the app never switches to offline mode. A timeout has no response, so
// isUnreachableError treats it as "server not reachable".
export const READ_TIMEOUT_MS = 20_000;
export const WRITE_TIMEOUT_MS = 30_000;
/** Imports, exports, reports, bulk sheet-sync reviews and offline snapshots: legitimately slow, or large on a weak signal. */
export const LONG_TIMEOUT_MS = 120_000;
const LONG_URL = /import|export|report|sync\/(snapshot|collisions)|sheet-sync|reconciliation|cutover|legacy|admin\//;

export function timeoutFor(config: { method?: string; url?: string; responseType?: string }): number {
  if (config.responseType === "blob" || LONG_URL.test(config.url ?? "")) return LONG_TIMEOUT_MS;
  return (config.method ?? "get").toLowerCase() === "get" ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS;
}

api.interceptors.request.use((config) => {
  if (!config.timeout) config.timeout = timeoutFor(config);
  const { accessToken: token, sessionExpiredAt } = useAuthStore.getState();
  if (sessionExpiredAt !== null && !(config.url ?? "").startsWith("/auth/")) {
    // D63: nothing is sent or read for an expired session. Having no response, this
    // counts as "server not reachable", so the forms stay in offline mode.
    throw new AxiosError("Session expired", "ERR_SESSION_EXPIRED", config);
  }
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// PR25E S1: a refresh failure only ends the session when the server gives a
// real authentication verdict. Network errors, timeouts and 5xx keep the
// session (the operator may be offline), mark the app offline, and are retried
// later with exponential backoff.
const AUTH_FAILURE_STATUSES = new Set([401, 403, 423]);
const BACKOFF_BASE_MS = 2_000;
const BACKOFF_MAX_MS = 120_000;

let refreshPromise: Promise<RefreshOutcome> | null = null;
let transientFailures = 0;
let nextRefreshAllowedAt = 0;

/** Test hook: reset backoff state. */
export function resetRefreshState(): void {
  refreshPromise = null;
  transientFailures = 0;
  nextRefreshAllowedAt = 0;
}

type RefreshOutcome = { kind: "token"; token: string } | { kind: "unreachable" } | { kind: "denied" };

async function refreshAccessToken(): Promise<RefreshOutcome> {
  const before = useAuthStore.getState();
  // The session here changed while this was on its way, so the answer must not touch it.
  // Another tab renewed the same user's session: go on with that token. Signed out, or
  // someone else signed in: this request belonged to a session that is over.
  const superseded = (): RefreshOutcome | null => {
    const now = useAuthStore.getState();
    if (now.accessToken === before.accessToken) return null;
    const sameUser = !!before.user && now.user?.id === before.user.id;
    if (sameUser && now.accessToken && now.sessionExpiredAt === null) return { kind: "token", token: now.accessToken };
    return { kind: "denied" };
  };
  try {
    const resp = await axios.post<{ access_token: string }>(
      "/api/v1/auth/refresh",
      {},
      {
        withCredentials: true,
        timeout: READ_TIMEOUT_MS,
        // Grants nothing: lets the server tell "ran out" from "revoked" when the cookie is gone (D63).
        headers: before.accessToken ? { Authorization: `Bearer ${before.accessToken}` } : {},
      }
    );
    const changed = superseded();
    if (changed) return changed;
    const token = resp.data.access_token;
    const sub = tokenUserId(token);
    if (before.user && sub !== null && sub !== String(before.user.id)) {
      // The browser's cookie now belongs to another user (signed in from another tab).
      useAuthStore.getState().logout();
      return { kind: "denied" };
    }
    useAuthStore.getState().setAccessToken(token);
    transientFailures = 0;
    nextRefreshAllowedAt = 0;
    setMarkedOffline(false);
    return { kind: "token", token };
  } catch (err) {
    const changed = superseded();
    if (changed) return changed;
    if (isUnreachableError(err)) {
      transientFailures += 1;
      const delay = Math.min(BACKOFF_BASE_MS * 2 ** (transientFailures - 1), BACKOFF_MAX_MS);
      nextRefreshAllowedAt = Date.now() + delay;
      setMarkedOffline(true);
      return { kind: "unreachable" };
    }
    const status = axios.isAxiosError(err) ? err.response?.status : undefined;
    const code = axios.isAxiosError(err) ? (err.response?.data as ApiError | undefined)?.code : undefined;
    // Forced password change: keep the session; the route redirect handles it.
    if (status === 403 && code === "PASSWORD_CHANGE_REQUIRED") {
      return { kind: "denied" };
    }
    // Only a real authentication verdict ends the session; any other
    // unexpected client error is not proof the session is invalid.
    if (status === 401 && code === "SESSION_EXPIRED") {
      useAuthStore.getState().expireSession(); // D63
    } else if (status !== undefined && AUTH_FAILURE_STATUSES.has(status)) {
      useAuthStore.getState().logout();
    }
    return { kind: "denied" };
  }
}

function singleFlightRefresh(): Promise<RefreshOutcome> {
  // Offline backoff window: do not hammer the server; fail fast, keep session.
  if (Date.now() < nextRefreshAllowedAt) return Promise.resolve({ kind: "unreachable" });
  refreshPromise ??= refreshAccessToken().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

/**
 * Only the session a request was sent with may be renewed for it. A late 401 must not
 * repeat one user's save under the next user's sign-in, and a refused sign-in (sent
 * without a token) must not bring back the session of whoever used this device before.
 */
function sentByCurrentUser(config: { headers?: { Authorization?: unknown } }): boolean {
  const sent = config.headers?.Authorization;
  const current = useAuthStore.getState().accessToken;
  if (typeof sent !== "string" || !current) return false;
  return tokenUserId(sent.replace(/^Bearer /, "")) === tokenUserId(current);
}

api.interceptors.response.use(
  (response) => {
    setMarkedOffline(false);
    // PR25E S4: every successful response is a server-time reading (design 11).
    captureFromResponseHeaders(response.headers);
    return response;
  },
  async (error: AxiosError<ApiError>) => {
    const original = error.config;
    if (isUnreachableError(error)) setMarkedOffline(true);
    // The backend refuses every route but /auth/me and /auth/change-password
    // while an administrator-set password is pending. The route guard
    // normally prevents getting here; this covers a stale profile. A full
    // navigation also drops any cached query state fetched before the change.
    if (error.response?.status === 403 && error.response.data?.code === "PASSWORD_CHANGE_REQUIRED") {
      if (window.location.pathname !== "/change-password") {
        window.location.assign("/change-password");
      }
      return Promise.reject(error);
    }
    // A wrong password is also a 401, but says nothing about the session: repeating it would
    // count as a second failed attempt towards the account lock.
    const wrongPassword = error.response?.data?.code === "INVALID_CREDENTIALS";
    if (error.response?.status === 401 && !wrongPassword && original && !(original as { _retry?: boolean })._retry && sentByCurrentUser(original)) {
      (original as { _retry?: boolean })._retry = true;
      const outcome = await singleFlightRefresh();
      if (outcome.kind === "token" && sentByCurrentUser(original)) {
        original.headers = original.headers ?? {};
        original.headers.Authorization = `Bearer ${outcome.token}`;
        return api.request(original);
      }
    }
    return Promise.reject(error);
  }
);

// D28 corrections: the server's text is English; these are shown to staff.
const CORRECTION_TEXT: Record<string, string> = {
  CORRECTION_NOT_PERMITTED: "แก้ได้เฉพาะรายการของตัวเองในกะเดียวกัน กรุณาแจ้งผู้ดูแลระบบ",
  CORRECTION_NOT_LATEST: "แก้ได้เฉพาะรายการล่าสุดของเครื่อง เครื่องนี้มีรายการใหม่กว่าแล้ว",
  CORRECTION_STATE_CHANGED: "สถานะเครื่องเปลี่ยนไปหลังรายการนี้ ยังไม่มีการแก้ไข กรุณาตรวจสถานะล่าสุด",
  CORRECTION_CONFLICT: "มีคนอื่นแก้รายการนี้ก่อนแล้ว กรุณารีเฟรชแล้วลองใหม่",
  UNDO_WINDOW_EXPIRED: "หมดเวลาเลิกทำแล้ว ใช้ “ยกเลิกรายการ” พร้อมเหตุผลแทน",
};

export function apiErrorMessage(error: unknown, fallback = "เกิดข้อผิดพลาด กรุณาลองใหม่"): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as ApiError | undefined;
    return (data?.code && CORRECTION_TEXT[data.code]) || (data?.detail ?? fallback);
  }
  return fallback;
}

/**
 * Message for a failed dispatch/receipt save. When no answer came back the server may
 * already have saved it. The Borrow and Return pages may simply repeat it (the server
 * recognises the same entry); elsewhere the operator checks the Monitor first.
 */
export function saveErrorMessage(error: unknown, fallback: string, opts: { repeatIsSafe?: boolean } = {}): string {
  if (axios.isAxiosError(error) && error.response?.status === 401 && useAuthStore.getState().sessionExpiredAt !== null) {
    return "เซสชันหมดอายุ รายการยังไม่ถูกบันทึก กดยืนยันอีกครั้งเพื่อเก็บไว้ในเครื่อง แล้วเข้าสู่ระบบเพื่อส่ง";
  }
  if (isUnreachableError(error)) {
    return opts.repeatIsSafe
      ? "ติดต่อเซิร์ฟเวอร์ไม่ได้ ยังไม่แน่ใจว่าบันทึกแล้วหรือยัง กดยืนยันอีกครั้งได้โดยไม่ต้องแก้ข้อมูล ระบบจะไม่บันทึกซ้ำ"
      : "ติดต่อเซิร์ฟเวอร์ไม่ได้ ยังไม่แน่ใจว่าบันทึกแล้วหรือยัง เมื่อเชื่อมต่อได้ให้ดูใน Monitor ก่อนกดยืนยันซ้ำ";
  }
  return apiErrorMessage(error, fallback);
}

// Roadmap PR8C (backend/app/core/exceptions.py's DomainError subclasses):
// the stable, machine-readable `code` field every backend error response
// carries. Callers that need to branch on the specific cause of a failure
// (e.g. ReturnPage distinguishing RECEIPT_RACE_LOST from
// TRANSACTION_ALREADY_RETURNED) must read this, never `detail` -- `detail`
// is a human-readable, free-text message not intended as a stable contract
// for behavior branching.
// Roadmap PR31: machine-readable extras of an error response (e.g. the
// DISPATCH_STATUS_WARNING details); undefined when the error carries none.
export function apiErrorDetails(error: unknown): Record<string, unknown> | undefined {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as ApiError | undefined;
    return data?.details;
  }
  return undefined;
}

export function apiErrorCode(error: unknown): string | undefined {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as ApiError | undefined;
    return data?.code;
  }
  return undefined;
}
