import axios, { type AxiosAdapter } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { queryClient } from "@/lib/queryClient";
import { api, LONG_TIMEOUT_MS, READ_TIMEOUT_MS, resetRefreshState, saveErrorMessage, WRITE_TIMEOUT_MS } from "@/services/api";
import { isMarkedOffline, isUnreachableError, setMarkedOffline } from "@/services/connectivity";
import { useAuthStore } from "@/store/authStore";

describe("api PASSWORD_CHANGE_REQUIRED handling", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends the user to the change-password page", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { pathname: "/equipment", assign });
    const adapter: AxiosAdapter = (config) =>
      Promise.reject({
        isAxiosError: true,
        config,
        response: { status: 403, data: { code: "PASSWORD_CHANGE_REQUIRED" }, config },
      });

    await expect(api.get("/equipment", { adapter })).rejects.toBeTruthy();
    expect(assign).toHaveBeenCalledWith("/change-password");
  });

  it("does not navigate when already on the change-password page", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { pathname: "/change-password", assign });
    const adapter: AxiosAdapter = (config) =>
      Promise.reject({
        isAxiosError: true,
        config,
        response: { status: 403, data: { code: "PASSWORD_CHANGE_REQUIRED" }, config },
      });

    await expect(api.get("/equipment", { adapter })).rejects.toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("api refresh handling (PR25E S1)", () => {
  function expired(): AxiosAdapter {
    return (config) =>
      Promise.reject({ isAxiosError: true, config, response: { status: 401, data: {}, config, headers: {} } });
  }

  beforeEach(() => {
    resetRefreshState();
    setMarkedOffline(false);
    useAuthStore.setState({ accessToken: "old", user: { id: "u1" } as never });
  });
  afterEach(() => vi.restoreAllMocks());

  it("keeps the session and marks offline when refresh hits a network error", async () => {
    vi.spyOn(axios, "post").mockRejectedValue(Object.assign(new Error("Network Error"), { isAxiosError: true }));
    await expect(api.get("/equipment", { adapter: expired() })).rejects.toBeTruthy();
    expect(useAuthStore.getState().accessToken).toBe("old");
    expect(useAuthStore.getState().user).not.toBeNull();
    expect(isMarkedOffline()).toBe(true);
  });

  it("keeps the session on a 503 from refresh and backs off", async () => {
    const post = vi.spyOn(axios, "post").mockRejectedValue({
      isAxiosError: true,
      response: { status: 503, data: {}, headers: {} },
    });
    await expect(api.get("/a", { adapter: expired() })).rejects.toBeTruthy();
    await expect(api.get("/b", { adapter: expired() })).rejects.toBeTruthy();
    expect(post).toHaveBeenCalledTimes(1); // second call inside backoff window
    expect(useAuthStore.getState().accessToken).toBe("old");
  });

  it("logs out when refresh returns 401", async () => {
    vi.spyOn(axios, "post").mockRejectedValue({
      isAxiosError: true,
      response: { status: 401, data: {}, headers: {} },
    });
    await expect(api.get("/equipment", { adapter: expired() })).rejects.toBeTruthy();
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(useAuthStore.getState().user).toBeNull();
  });

  it("logs out when refresh reports ACCOUNT_LOCKED", async () => {
    vi.spyOn(axios, "post").mockRejectedValue({
      isAxiosError: true,
      response: { status: 423, data: { code: "ACCOUNT_LOCKED" }, headers: {} },
    });
    await expect(api.get("/equipment", { adapter: expired() })).rejects.toBeTruthy();
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it("does not log out on PASSWORD_CHANGE_REQUIRED from refresh", async () => {
    vi.spyOn(axios, "post").mockRejectedValue({
      isAxiosError: true,
      response: { status: 403, data: { code: "PASSWORD_CHANGE_REQUIRED" }, headers: {} },
    });
    await expect(api.get("/equipment", { adapter: expired() })).rejects.toBeTruthy();
    expect(useAuthStore.getState().accessToken).toBe("old");
  });

  it("shares one refresh across concurrent requests and retries them", async () => {
    let resolveRefresh!: (v: unknown) => void;
    const post = vi.spyOn(axios, "post").mockReturnValue(
      new Promise((r) => {
        resolveRefresh = r;
      }) as never
    );
    const adapter: AxiosAdapter = (config) => {
      if (config.headers.Authorization === "Bearer new") {
        return Promise.resolve({ data: "ok", status: 200, statusText: "OK", headers: {}, config });
      }
      return Promise.reject({ isAxiosError: true, config, response: { status: 401, data: {}, config, headers: {} } });
    };
    const calls = [api.get("/a", { adapter }), api.get("/b", { adapter }), api.get("/c", { adapter })];
    await new Promise((r) => setTimeout(r, 0));
    resolveRefresh({ data: { access_token: "new" } });
    const results = await Promise.all(calls);
    expect(results.map((r) => r.data)).toEqual(["ok", "ok", "ok"]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().accessToken).toBe("new");
  });
});

describe("isUnreachableError", () => {
  it("classifies network, gateway and html responses as unreachable, auth as not", () => {
    const e = (response?: object) => ({ isAxiosError: true, response });
    expect(isUnreachableError(e())).toBe(true);
    expect(isUnreachableError(e({ status: 502, headers: {} }))).toBe(true);
    expect(isUnreachableError(e({ status: 200, headers: { "content-type": "text/html" } }))).toBe(true);
    expect(isUnreachableError(e({ status: 401, headers: {} }))).toBe(false);
    expect(isUnreachableError(e({ status: 409, headers: {} }))).toBe(false);
    expect(isUnreachableError(new Error("x"))).toBe(false);
  });
});

describe("logout wipe", () => {
  it("clears the query cache", () => {
    queryClient.setQueryData(["x"], 1);
    useAuthStore.getState().logout();
    expect(queryClient.getQueryData(["x"])).toBeUndefined();
  });
});

describe("request time limits (Owner 2026-12-22)", () => {
  beforeEach(() => setMarkedOffline(false));
  const seen: AxiosAdapter = (config) => Promise.resolve({ data: config.timeout, status: 200, statusText: "", headers: {}, config });

  it.each([
    ["get", "/equipment", undefined, READ_TIMEOUT_MS],
    ["get", "/sync/conflicts", undefined, READ_TIMEOUT_MS],
    ["post", "/transactions/dispatch-batch", undefined, WRITE_TIMEOUT_MS],
    ["get", "/sync/snapshot", undefined, LONG_TIMEOUT_MS],
    ["post", "/import-sessions/1/execute", undefined, LONG_TIMEOUT_MS],
    ["post", "/sync/conflicts/dismiss-sheet-sync", undefined, LONG_TIMEOUT_MS],
    ["get", "/anything", "blob", LONG_TIMEOUT_MS],
  ] as const)("%s %s", async (method, url, responseType, expected) => {
    expect((await api.request({ method, url, responseType, adapter: seen })).data).toBe(expected);
  });

  it("keeps a limit set by the caller", async () => {
    expect((await api.get("/equipment", { timeout: 5, adapter: seen })).data).toBe(5);
  });

  it("a timed-out request switches the app to offline mode", async () => {
    const adapter: AxiosAdapter = (config) =>
      Promise.reject({ isAxiosError: true, code: "ECONNABORTED", message: "timeout exceeded", config });
    await expect(api.get("/equipment", { adapter })).rejects.toBeTruthy();
    expect(isMarkedOffline()).toBe(true);
  });

  it("an unanswered save says the result is unknown; a refusal keeps the server's reason", () => {
    expect(saveErrorMessage({ isAxiosError: true }, "x")).toMatch(/ยังไม่แน่ใจว่าบันทึกแล้วหรือยัง/);
    expect(saveErrorMessage({ isAxiosError: true, response: { status: 409, data: { detail: "busy" } } }, "x")).toBe("busy");
  });
});

describe("a refused request belongs to the session it was sent with (2026-12-27)", () => {
  const token = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`;
  const user = (id: string) => ({ id, role: "equipment_pool_staff" }) as never;
  const refused = (config: unknown) => ({ isAxiosError: true, config, response: { status: 401, data: {}, config, headers: {} } });

  beforeEach(() => {
    resetRefreshState();
    setMarkedOffline(false);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({ accessToken: null, user: null, sessionExpiredAt: null });
  });

  it.each(["signed in as u2", "signed out"])("a late 401 never repeats u1's save once the device is %s", async (now) => {
    useAuthStore.setState({ accessToken: token("u1"), user: user("u1"), sessionExpiredAt: null });
    const refresh = vi.spyOn(axios, "post").mockResolvedValue({ data: { access_token: token("u2") } });
    let refuse!: () => void;
    const adapter = vi.fn<AxiosAdapter>((config) => new Promise((_, reject) => (refuse = () => reject(refused(config)))));
    const save = api.post("/transactions/dispatch-batch", {}, { adapter }).catch(() => "refused");
    await vi.waitFor(() => expect(adapter).toHaveBeenCalledTimes(1));
    useAuthStore.getState().logout();
    if (now !== "signed out") {
      useAuthStore.getState().setAccessToken(token("u2"));
      useAuthStore.getState().setUser(user("u2"));
    }
    const before = useAuthStore.getState().accessToken;
    refuse();
    expect(await save).toBe("refused");
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    expect(useAuthStore.getState().accessToken).toBe(before);
  });

  it("a wrong password does not bring back the previous user's session, and is tried once", async () => {
    useAuthStore.setState({ accessToken: null, user: null, sessionExpiredAt: null });
    const refresh = vi.spyOn(axios, "post").mockResolvedValue({ data: { access_token: token("u1") } });
    const adapter = vi.fn<AxiosAdapter>((config) => Promise.reject(refused(config)));
    await expect(api.post("/auth/login", {}, { adapter })).rejects.toBeTruthy();
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it("a wrong current password is sent once, not twice towards the account lock", async () => {
    useAuthStore.setState({ accessToken: token("u1"), user: user("u1"), sessionExpiredAt: null });
    const refresh = vi.spyOn(axios, "post").mockResolvedValue({ data: { access_token: token("u1") } });
    const adapter = vi.fn<AxiosAdapter>((config) =>
      Promise.reject({ isAxiosError: true, config, response: { status: 401, data: { code: "INVALID_CREDENTIALS" }, config, headers: {} } }),
    );
    await expect(api.post("/auth/change-password", {}, { adapter })).rejects.toBeTruthy();
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user).not.toBeNull();
  });

  it("the same user's request is still renewed and repeated", async () => {
    useAuthStore.setState({ accessToken: token("u1"), user: user("u1"), sessionExpiredAt: null });
    vi.spyOn(axios, "post").mockResolvedValue({ data: { access_token: token("u1") } });
    let calls = 0;
    const adapter = vi.fn<AxiosAdapter>((config) =>
      ++calls === 1
        ? Promise.reject(refused(config))
        : Promise.resolve({ data: 1, status: 200, statusText: "", headers: {}, config }),
    );
    expect((await api.get("/equipment", { adapter })).data).toBe(1);
  });
});
