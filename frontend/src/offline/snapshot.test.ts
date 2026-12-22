import "fake-indexeddb/auto";

import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SnapshotFetch, SnapshotSection } from "@/services/syncClient";
import { useAuthStore } from "@/store/authStore";

import { invalidateOperationalData } from "@/lib/invalidateOperationalData";
import { closeOfflineDb, getMeta, listRefs, upsertRefs, wipeOnLogout } from "./offlineStore";
import { resetServerTimeState } from "./serverTime";
import { noteSavedMovements, REFRESH_AFTER_SAVE_MS, refreshSnapshot, startSnapshotRefresh } from "./snapshot";

type Call = { section: SnapshotSection; cursor: string | null; etag: string | null };
const calls: Call[] = [];
let handler: (c: Call) => SnapshotFetch;

vi.mock("@/services/syncClient", async (orig) => ({
  ...(await orig<typeof import("@/services/syncClient")>()),
  fetchSnapshotPage: async (section: SnapshotSection, o: { cursor?: string | null; etag?: string | null }) => {
    const c = { section, cursor: o.cursor ?? null, etag: o.etag ?? null };
    calls.push(c);
    return handler(c);
  },
}));

const page = (
  section: SnapshotSection,
  ids: string[],
  next: string | null,
  etag: string,
  extra: Record<string, unknown> = {},
): SnapshotFetch => ({
  notModified: false,
  etag,
  page: {
    section,
    items: ids.map((id) => ({ id, ...extra })),
    next_cursor: next,
    etag,
    server_time: "2026-10-13T10:00:00Z",
  },
});

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetServerTimeState();
  calls.length = 0;
  useAuthStore.setState({ accessToken: "t", user: { id: "u1" } as never });
});
afterEach(async () => {
  await closeOfflineDb();
  useAuthStore.setState({ accessToken: null, user: null });
});

describe("refreshSnapshot", () => {
  it("pages through every section, upserts by id (equipment may repeat) and records last_snapshot_at", async () => {
    handler = (c) => {
      if (c.section === "equipment" && c.cursor === null) return page("equipment", ["e1", "e2"], "c1", '"a"', { v: 1 });
      if (c.section === "equipment") return page("equipment", ["e2", "e3"], null, '"b"', { v: 2 }); // e2 repeated
      return page(c.section, [`${c.section}-1`], null, `"${c.section}"`);
    };
    const before = Date.now();
    const res = await refreshSnapshot();
    expect(res).toMatchObject({ pagesFetched: 6, pagesNotModified: 0 });
    const eq = await listRefs("ref_equipment");
    expect(eq.map((r) => r.id).sort()).toEqual(["e1", "e2", "e3"]);
    expect(eq.find((r) => r.id === "e2")).toMatchObject({ v: 2 }); // later page wins
    expect((await listRefs("ref_open_tx")).map((r) => r.id)).toEqual(["open_transactions-1"]);
    expect(await getMeta<number>("last_snapshot_at")).toBeGreaterThanOrEqual(before);
  });

  it("sends the remembered ETag, follows a 304 using the stored cursor and ids, and keeps those rows", async () => {
    handler = (c) =>
      c.section === "equipment" && c.cursor === null
        ? page("equipment", ["e1"], "c1", '"a"')
        : c.section === "equipment"
          ? page("equipment", ["e2"], null, '"b"')
          : page(c.section, [], null, `"${c.section}"`);
    await refreshSnapshot();
    calls.length = 0;

    handler = (c) => {
      if (c.section === "equipment" && c.cursor === null) return { notModified: true }; // unchanged first page
      if (c.section === "equipment") return page("equipment", ["e2", "e9"], null, '"b2"'); // changed second page
      return { notModified: true };
    };
    const res = await refreshSnapshot();
    const first = calls.find((c) => c.section === "equipment" && c.cursor === null)!;
    expect(first.etag).toBe('"a"');
    expect(calls.find((c) => c.cursor === "c1")!.etag).toBe('"b"');
    expect(res!.pagesNotModified).toBeGreaterThanOrEqual(1);
    expect((await listRefs("ref_equipment")).map((r) => r.id).sort()).toEqual(["e1", "e2", "e9"]);
  });

  it("prunes rows absent from a completed scan but never on a failed one", async () => {
    handler = (c) => page(c.section, c.section === "wards" ? ["w1", "w2"] : [], null, `"${c.section}1"`);
    await refreshSnapshot();
    handler = (c) => page(c.section, c.section === "wards" ? ["w1"] : [], null, `"${c.section}2"`);
    const ok = await refreshSnapshot();
    expect(ok!.rowsPruned).toBe(1);
    expect((await listRefs("ref_wards")).map((r) => r.id)).toEqual(["w1"]);

    handler = (c) => {
      if (c.section === "wards" && c.cursor === null) return page("wards", ["w1", "w3"], "next", '"x"');
      if (c.section === "wards") throw new Error("network down"); // second page fails
      return page(c.section, [], null, `"${c.section}3"`);
    };
    await expect(refreshSnapshot()).rejects.toThrow("network down");
    // w3 was upserted (harmless), nothing was pruned, and the snapshot time did not advance.
    expect((await listRefs("ref_wards")).map((r) => r.id).sort()).toEqual(["w1", "w3"]);
  });

  it("does not advance last_snapshot_at when a later section fails", async () => {
    handler = (c) => page(c.section, [], null, `"${c.section}"`);
    await refreshSnapshot();
    const t1 = await getMeta<number>("last_snapshot_at");
    await new Promise((r) => setTimeout(r, 5));
    handler = (c) => {
      if (c.section === "locations") throw new Error("boom");
      return page(c.section, [], null, `"${c.section}-2"`);
    };
    await expect(refreshSnapshot()).rejects.toThrow("boom");
    expect(await getMeta<number>("last_snapshot_at")).toBe(t1);
  });

  it("is skipped without a signed-in user and writes nothing after a mid-scan logout", async () => {
    useAuthStore.setState({ accessToken: null, user: null });
    expect(await refreshSnapshot()).toBeNull();
    expect(calls).toHaveLength(0);

    useAuthStore.setState({ accessToken: "t", user: { id: "u1" } as never });
    handler = (c) => {
      if (c.section === "equipment") useAuthStore.setState({ accessToken: null, user: null }); // logout during fetch
      return page(c.section, ["x"], null, '"z"');
    };
    expect(await refreshSnapshot()).toBeNull();
    expect(await listRefs("ref_equipment")).toEqual([]);
    expect(await getMeta("last_snapshot_at")).toBeUndefined();
  });

  it("a logout wipe also forgets page ETags, so the next refresh refetches instead of trusting a 304", async () => {
    handler = (c) => page(c.section, ["r"], null, `"${c.section}"`);
    await refreshSnapshot();
    await wipeOnLogout();
    calls.length = 0;
    handler = (c) => page(c.section, ["r"], null, `"${c.section}"`);
    await refreshSnapshot();
    expect(calls.every((c) => c.etag === null)).toBe(true);
    expect((await listRefs("ref_wards")).map((r) => r.id)).toEqual(["r"]);
  });
});

describe("saves made on this device (Owner 2026-12-22)", () => {
  const dispatchMove = { type: "dispatch" as const, transaction_id: "t9", equipment_id: "e1", ward_id: "w1", borrowed_at: "2026-12-22T01:00:00Z", checks: { kind: "standard" } };
  const server = { status: "available_at_pool", open: [] as string[] };
  const answer = (c: Call): SnapshotFetch =>
    c.section === "equipment"
      ? page("equipment", ["e1"], null, `"${server.status}"`, { status: server.status })
      : c.section === "open_transactions"
        ? page("open_transactions", server.open, null, `"o${server.open.length}"`, { equipment_id: "e1" })
        : page(c.section, [], null, '"x"');

  beforeEach(() => {
    Object.assign(server, { status: "available_at_pool", open: [] });
    handler = answer;
  });

  it("a dispatch, then its receipt, show at once in the offline copy", async () => {
    await refreshSnapshot();
    await noteSavedMovements([dispatchMove]);
    expect(await listRefs("ref_equipment")).toMatchObject([{ id: "e1", status: "issued_to_ward" }]);
    expect(await listRefs("ref_open_tx")).toMatchObject([{ id: "t9", equipment_id: "e1", ward_id: "w1" }]);
    await noteSavedMovements([{ type: "receipt", transaction_id: "t9", outcome: "defective" }]);
    expect(await listRefs("ref_equipment")).toMatchObject([{ status: "unavailable_defective" }]);
    expect(await listRefs("ref_open_tx")).toEqual([]);
    calls.length = 0;
    await refreshSnapshot(); // reads both sections in full: no remembered ETag for the old rows
    expect(calls.find((c) => c.section === "equipment")?.etag).toBeNull();
    expect(calls.find((c) => c.section === "open_transactions")?.etag).toBeNull();
    expect(await listRefs("ref_equipment")).toMatchObject([{ status: "available_at_pool" }]);
  });

  it("an answer requested before the save never overwrites it", async () => {
    await refreshSnapshot();
    let raced = false;
    handler = (c) => {
      const old = answer(c);
      if (c.section === "equipment" && !raced) {
        raced = true;
        Object.assign(server, { status: "issued_to_ward", open: ["t9"] });
        void noteSavedMovements([dispatchMove]);
        return page("equipment", ["e1"], null, '"stale"', { status: "available_at_pool" });
      }
      return old;
    };
    await refreshSnapshot();
    expect(await listRefs("ref_equipment")).toMatchObject([{ status: "issued_to_ward" }]);
    expect(await listRefs("ref_open_tx")).toMatchObject([{ id: "t9" }]);
  });

  it("an undone dispatch puts the device back at once", async () => {
    await refreshSnapshot();
    await noteSavedMovements([dispatchMove]);
    await noteSavedMovements([{ type: "state", equipment_id: "e1", status: "available_at_pool" }]);
    expect(await listRefs("ref_equipment")).toMatchObject([{ status: "available_at_pool" }]);
    expect(await listRefs("ref_open_tx")).toEqual([]);
  });

  it("an undone re-dispatch never leaves its own transaction to be received", async () => {
    await refreshSnapshot();
    await noteSavedMovements([dispatchMove]);
    await noteSavedMovements([{ type: "state", equipment_id: "e1", status: "issued_to_ward", closed_transaction_id: "t9" }]);
    expect(await listRefs("ref_equipment")).toMatchObject([{ status: "issued_to_ward" }]);
    expect(await listRefs("ref_open_tx")).toEqual([]);
  });

  it("writes nothing for a device that is not in the copy (wiped at logout)", async () => {
    await noteSavedMovements([dispatchMove]);
    expect(await listRefs("ref_open_tx")).toEqual([]);
    await upsertRefs("ref_equipment", [{ id: "other" }]);
    await noteSavedMovements([{ type: "receipt", transaction_id: "unknown", outcome: "usable" }]);
    expect(await listRefs("ref_equipment")).toEqual([{ id: "other" }]);
  });

  it("refreshes shortly after a save, but not after a sync run that delivered nothing", async () => {
    const stop = startSnapshotRefresh();
    await vi.waitFor(async () => expect(await getMeta("last_snapshot_at")).toBeDefined());
    calls.length = 0;
    void invalidateOperationalData(undefined, { saved: false });
    await new Promise((r) => setTimeout(r, REFRESH_AFTER_SAVE_MS + 200));
    expect(calls).toHaveLength(0);
    void invalidateOperationalData();
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0), { timeout: REFRESH_AFTER_SAVE_MS + 1000 });
    stop();
    await refreshSnapshot();
  });
});
