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

import { fetchEquipmentForBcm, pickExactBcm, resolveBcmText, sameBcm } from "@/components/entry/lookup";

const s = (bcm_code: string) => ({ id: `id-${bcm_code}`, bcm_code });

beforeEach(() => {
  searchBcmSuggestions.mockReset();
  searchCachedBcm.mockReset();
});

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

describe("resolveBcmText cache first", () => {
  it("online: an exact cached match resolves without waiting for the network", async () => {
    searchCachedBcm.mockResolvedValue([s("BCM03206")]);
    searchBcmSuggestions.mockReturnValue(new Promise(() => {})); // never settles
    expect((await resolveBcmText("BCM03206", false))?.id).toBe("id-BCM03206");
    expect(searchBcmSuggestions).not.toHaveBeenCalled();
  });

  it("online: a cache miss or a near-code cache hit falls through to the server", async () => {
    searchCachedBcm.mockResolvedValue([s("BCM03203")]);
    searchBcmSuggestions.mockResolvedValue([s("BCM03206")]);
    expect((await resolveBcmText("BCM03206", false))?.id).toBe("id-BCM03206");
    expect(searchBcmSuggestions).toHaveBeenCalledTimes(1);
  });

  it("online: an unreadable cache still falls through to the server; empty text does nothing", async () => {
    searchCachedBcm.mockRejectedValue(new Error("idb"));
    searchBcmSuggestions.mockResolvedValue([s("BCM03206")]);
    expect((await resolveBcmText("BCM03206", false))?.id).toBe("id-BCM03206");
    expect(await resolveBcmText("  ", false)).toBeNull();
  });
});

describe("fetchEquipmentForBcm (stale cache guard)", () => {
  it("sameBcm follows the exact-code rule", () => {
    expect(sameBcm("BCM03206", "3206")).toBe(true);
    expect(sameBcm("BCM03203", "3206")).toBe(false);
    expect(sameBcm(null, "3206")).toBe(false);
  });

  it("rejects a device whose code changed and nothing else holds the code", async () => {
    searchBcmSuggestions.mockResolvedValue([s("BCM03206")]); // server still lists id-BCM03206 (same id)
    const fetchById = vi.fn(async (id: string) => ({ id, bcm_code: "BCM999" }));
    expect(await fetchEquipmentForBcm("BCM03206", s("BCM03206"), fetchById)).toBeNull();
  });

  it("re-resolves to the device that now holds the code", async () => {
    searchBcmSuggestions.mockResolvedValue([{ id: "B", bcm_code: "BCM03206" }]);
    const fetchById = vi.fn(async (id: string) => ({ id, bcm_code: id === "B" ? "BCM03206" : "BCM999" }));
    expect((await fetchEquipmentForBcm("BCM03206", { id: "A", bcm_code: "BCM03206" }, fetchById))?.id).toBe("B");
  });
});
