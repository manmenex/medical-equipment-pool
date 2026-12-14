import { beforeEach, describe, expect, it, vi } from "vitest";

const searchBcmSuggestions = vi.fn();
const searchCachedBcm = vi.fn();

vi.mock("@/services/equipment", () => ({
  searchBcmSuggestions: (...a: unknown[]) => searchBcmSuggestions(...a),
}));
vi.mock("@/offline/localOps", async (orig) => ({
  ...(await orig<typeof import("@/offline/localOps")>()),
  searchCachedBcm: (...a: unknown[]) => searchCachedBcm(...a),
}));

import { pickExactBcm, resolveBcmText } from "@/components/entry/lookup";

const s = (bcm_code: string) => ({ id: `id-${bcm_code}`, bcm_code });

describe("pickExactBcm", () => {
  it("never accepts a near code: a scan of 3206 is not 3203", () => {
    expect(pickExactBcm([s("BCM03203")], "BCM03206")).toBeNull();
    expect(pickExactBcm([s("BCM03203")], "3206")).toBeNull();
    expect(pickExactBcm([s("BCM03203")], "03206")).toBeNull();
  });

  it("does not take a lone partial match (old single-suggestion fallback)", () => {
    expect(pickExactBcm([s("BCM03203")], "BCM0320")).toBeNull();
    expect(pickExactBcm([s("BCM03203")], "320")).toBeNull();
    expect(pickExactBcm([s("BCM032031")], "3203")).toBeNull();
  });

  it("picks the exact code among partial matches", () => {
    const list = [s("BCM03203"), s("BCM03206"), s("BCM32060")];
    expect(pickExactBcm(list, "BCM03206")?.bcm_code).toBe("BCM03206");
    expect(pickExactBcm(list, "bcm03206")?.bcm_code).toBe("BCM03206");
    expect(pickExactBcm(list, " 03206 ")?.bcm_code).toBe("BCM03206");
  });

  it("accepts digits typed without leading zeros only when one device has that number", () => {
    expect(pickExactBcm([s("BCM03206"), s("BCM32060")], "3206")?.bcm_code).toBe("BCM03206");
    expect(pickExactBcm([s("BCM03206"), s("BCM003206")], "3206")).toBeNull();
  });

  it("returns null for empty or prefix-only text", () => {
    expect(pickExactBcm([s("BCM03206")], "")).toBeNull();
    expect(pickExactBcm([s("BCM03206")], "BCM")).toBeNull();
  });
});

describe("resolveBcmText", () => {
  beforeEach(() => {
    searchBcmSuggestions.mockReset();
    searchCachedBcm.mockReset();
  });

  it("online: rejects 3206 when the search only returns 3203", async () => {
    searchBcmSuggestions.mockResolvedValue([s("BCM03203")]);
    expect(await resolveBcmText("BCM03206", false)).toBeNull();
  });

  it("offline: rejects a lone partial match from the cached search", async () => {
    searchCachedBcm.mockResolvedValue([s("BCM03203")]);
    expect(await resolveBcmText("BCM0320", true)).toBeNull();
  });

  it("finds the exact device online and offline", async () => {
    searchBcmSuggestions.mockResolvedValue([s("BCM03203"), s("BCM03206")]);
    searchCachedBcm.mockResolvedValue([s("BCM03206")]);
    expect((await resolveBcmText("BCM03206", false))?.id).toBe("id-BCM03206");
    expect((await resolveBcmText("BCM03206", true))?.id).toBe("id-BCM03206");
  });
});
