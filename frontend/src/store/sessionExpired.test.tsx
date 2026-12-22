import { render, screen } from "@testing-library/react";
import axios, { type AxiosAdapter } from "axios";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProtectedRoute } from "@/components/ProtectedRoute";
import { syncNow } from "@/offline/syncWorker";
import { api, resetRefreshState, saveErrorMessage } from "@/services/api";
import { isUnreachableError, setMarkedOffline } from "@/services/connectivity";
import { canWorkExpired, EXPIRED_WORK_MS, useAuthStore } from "@/store/authStore";

// D63: an expired (never a revoked) session keeps the same user keying offline.
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: useAuthStore.getState().user }) }));

const USER = { id: "u1", role: "equipment_pool_staff", must_change_password: false } as never;
const token = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`;
const state = () => useAuthStore.getState();
const expired401: AxiosAdapter = (config) =>
  Promise.reject({ isAxiosError: true, config, response: { status: 401, data: {}, config, headers: {} } });
const refreshAnswers = (code: string) =>
  vi.spyOn(axios, "post").mockRejectedValue({ isAxiosError: true, response: { status: 401, data: { code }, headers: {} } });

beforeEach(() => {
  resetRefreshState();
  setMarkedOffline(false);
  useAuthStore.setState({ accessToken: "old", user: USER, sessionExpiredAt: null });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("expired session (D63)", () => {
  it("keeps the user, then neither sends nor reads anything", async () => {
    refreshAnswers("SESSION_EXPIRED");
    const err = await api.get("/equipment", { adapter: expired401 }).catch((e: unknown) => e);
    expect(state().user).toBe(USER);
    expect(state().sessionExpiredAt).not.toBeNull();
    expect(saveErrorMessage(err, "x")).toMatch(/เซสชันหมดอายุ.*เก็บไว้ในเครื่อง/);

    const adapter = vi.fn();
    const blocked = await api.post("/transactions/dispatch-batch", {}, { adapter }).catch((e: unknown) => e);
    expect(adapter).not.toHaveBeenCalled();
    expect(isUnreachableError(blocked)).toBe(true);
    expect(await syncNow({ force: true })).toBe("skipped_no_user");
  });

  it("a revoked session ends at once, as before", async () => {
    refreshAnswers("INVALID_REFRESH_TOKEN");
    await api.get("/equipment", { adapter: expired401 }).catch(() => undefined);
    expect(state()).toMatchObject({ user: null, accessToken: null, sessionExpiredAt: null });
  });

  it.each([
    ["a read-only user", { role: "read_only" }],
    ["a pending password change", { must_change_password: true }],
  ])("ends the session for %s", (_n, over) => {
    useAuthStore.setState({ user: { ...(USER as object), ...over } as never });
    state().expireSession();
    expect(state().user).toBeNull();
  });

  it("ends the session when another tab has signed out", () => {
    localStorage.setItem("mep-auth", JSON.stringify({ state: { accessToken: null, user: null }, version: 0 }));
    state().expireSession();
    expect(state().user).toBeNull();
  });

  it("signing in again: same user continues, another user starts clean", () => {
    state().expireSession();
    state().setAccessToken(token("u1"));
    expect(state()).toMatchObject({ user: USER, sessionExpiredAt: null });

    state().expireSession();
    state().setAccessToken(token("u2"));
    expect(state()).toMatchObject({ user: null, accessToken: token("u2"), sessionExpiredAt: null });

    useAuthStore.setState({ accessToken: "old", user: USER, sessionExpiredAt: Date.now() });
    state().setAccessToken("unreadable");
    expect(state().user).toBeNull();
  });

  it("lasts 24 hours and is not extended by setting the clock back", () => {
    expect(canWorkExpired(1_000, 1_000 + EXPIRED_WORK_MS - 1)).toBe(true);
    expect(canWorkExpired(1_000, 1_000 + EXPIRED_WORK_MS)).toBe(false);
    expect(canWorkExpired(1_000, 999)).toBe(false);
  });

  it.each([
    [1, "work"],
    [EXPIRED_WORK_MS + 1, "login"],
  ])("route guard after %i ms shows %s", async (age, shown) => {
    useAuthStore.setState({ sessionExpiredAt: Date.now() - age });
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<ProtectedRoute>work</ProtectedRoute>} />
          <Route path="/login" element={<p>login</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText(shown)).toBeInTheDocument();
  });
});
