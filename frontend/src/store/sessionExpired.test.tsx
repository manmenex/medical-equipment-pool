import { render, screen } from "@testing-library/react";
import axios, { type AxiosAdapter } from "axios";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProtectedRoute } from "@/components/ProtectedRoute";
import { syncNow } from "@/offline/syncWorker";
import { api, resetRefreshState, saveErrorMessage } from "@/services/api";
import { isUnreachableError, setMarkedOffline } from "@/services/connectivity";
import { canWorkExpired, EXPIRED_WORK_MS, followOtherTabs, useAuthStore } from "@/store/authStore";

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

  it("discards a refresh answer that arrives after a sign-out or another sign-in", async () => {
    for (const later of [() => state().logout(), () => (state().logout(), state().setAccessToken(token("u2")))]) {
      resetRefreshState();
      useAuthStore.setState({ accessToken: "old", user: USER, sessionExpiredAt: null });
      let answer!: (v: unknown) => void;
      vi.spyOn(axios, "post").mockReturnValue(new Promise((r) => (answer = r)) as never);
      const call = api.get("/equipment", { adapter: expired401 }).catch(() => undefined);
      await vi.waitFor(() => expect(axios.post).toHaveBeenCalled());
      later();
      const current = state().accessToken;
      answer({ data: { access_token: token("u1") } });
      await call;
      expect(state().accessToken).toBe(current);
      vi.restoreAllMocks();
    }
  });

  it("a refresh answer for another user ends the session instead of mixing users", async () => {
    vi.spyOn(axios, "post").mockResolvedValue({ data: { access_token: token("u2") } });
    await api.get("/equipment", { adapter: expired401 }).catch(() => undefined);
    expect(state()).toMatchObject({ user: null, accessToken: null });
  });

  it("goes on with the token another tab renewed meanwhile, whatever its own answer", async () => {
    for (const own of ["ok", "fail"]) {
      resetRefreshState();
      useAuthStore.setState({ accessToken: "old", user: USER, sessionExpiredAt: null });
      let ok!: (v: unknown) => void;
      let fail!: (e: unknown) => void;
      vi.spyOn(axios, "post").mockReturnValue(new Promise((r, j) => ((ok = r), (fail = j))) as never);
      const adapter: AxiosAdapter = (config) =>
        config.headers.Authorization === "Bearer from-other-tab"
          ? Promise.resolve({ data: "saved", status: 200, statusText: "", headers: {}, config })
          : expired401(config);
      const call = api.post("/x", {}, { adapter });
      await vi.waitFor(() => expect(axios.post).toHaveBeenCalled());
      useAuthStore.setState({ accessToken: "from-other-tab" });
      if (own === "ok") ok({ data: { access_token: token("u1") } });
      else fail({ isAxiosError: true, response: { status: 401, data: { code: "INVALID_REFRESH_TOKEN" }, headers: {} } });
      expect((await call).data).toBe("saved");
      expect(state()).toMatchObject({ accessToken: "from-other-tab", user: USER });
      vi.restoreAllMocks();
    }
  });

  it("another user's token over a live session never keeps the previous profile", () => {
    state().setAccessToken(token("u1"));
    expect(state().user).toBe(USER); // the same user renewed
    state().setAccessToken(token("u2"));
    expect(state()).toMatchObject({ accessToken: token("u2"), user: null });
  });

  it("reloads as soon as another user's token is stored, before their profile is", () => {
    const reload = vi.fn();
    const stop = followOtherTabs(reload);
    const store = (sub: string) => {
      const value = JSON.stringify({ state: { accessToken: token(sub), user: null, sessionExpiredAt: null }, version: 0 });
      localStorage.setItem("mep-auth", value);
      window.dispatchEvent(new StorageEvent("storage", { key: "mep-auth", newValue: value }));
    };
    store("u2");
    expect(reload).toHaveBeenCalledTimes(1);
    useAuthStore.setState({ user: USER });
    store("u1");
    expect(reload).toHaveBeenCalledTimes(1);
    stop();
  });

  it("follows other tabs without overwriting their session", async () => {
    const reload = vi.fn();
    const stop = followOtherTabs(reload);
    const change = (s: object) => {
      const value = JSON.stringify({ state: s, version: 0 });
      localStorage.setItem("mep-auth", value);
      window.dispatchEvent(new StorageEvent("storage", { key: "mep-auth", newValue: value }));
    };
    state().expireSession();
    change({ accessToken: "t1", user: USER, sessionExpiredAt: null });
    await vi.waitFor(() => expect(state()).toMatchObject({ accessToken: "t1", sessionExpiredAt: null }));

    // Another user: start over; nothing of this tab's form may go on under them.
    change({ accessToken: "t2", user: { id: "u2" }, sessionExpiredAt: null });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(state().user).toEqual(USER);
    expect(localStorage.getItem("mep-auth")).toContain("u2");

    change({ accessToken: null, user: null, sessionExpiredAt: null });
    await vi.waitFor(() => expect(state().user).toBeNull());
    expect(reload).toHaveBeenCalledTimes(1);
    stop();
  });

  it("an expiry already seen in another tab does not restart the 24 hours", () => {
    const earlier = Date.now() - EXPIRED_WORK_MS + 60_000;
    localStorage.setItem("mep-auth", JSON.stringify({ state: { accessToken: "old", user: USER, sessionExpiredAt: earlier }, version: 0 }));
    state().expireSession();
    expect(state().sessionExpiredAt).toBe(earlier);
  });

  it("accepts a session stored by an app version without sessionExpiredAt", async () => {
    localStorage.setItem("mep-auth", JSON.stringify({ state: { accessToken: "a", user: USER }, version: 0 }));
    await useAuthStore.persist.rehydrate();
    expect(state()).toMatchObject({ accessToken: "a", sessionExpiredAt: null });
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
