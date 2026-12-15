import "fake-indexeddb/auto";

import {
  dehydrate,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { queryClient } from "@/lib/queryClient";
import {
  clearPersistedQueryCache,
  isPersistableKey,
  PERSIST_KEY,
  shouldPersistQuery,
} from "@/lib/queryPersist";
import { EquipmentListPage } from "@/pages/EquipmentListPage";
import { useAuthStore, whenLogoutWipeDone } from "@/store/authStore";

const searchEquipment = vi.fn();
vi.mock("@/services/equipment", () => ({
  searchEquipment: (...a: unknown[]) => searchEquipment(...a),
}));
vi.mock("@/services/masterData", () => ({
  listCategories: () => Promise.resolve([]),
}));

function fill(qc: QueryClient, key: unknown[], data: unknown) {
  qc.setQueryData(key, data);
}

beforeEach(() => {
  localStorage.clear();
  searchEquipment.mockReset().mockReturnValue(new Promise(() => undefined)); // never resolves
});

describe("persisted query cache", () => {
  it("persists only allowlisted list/search/reference keys", () => {
    expect(
      isPersistableKey(["equipment", "search", "", "", "", "", false, false]),
    ).toBe(true);
    expect(isPersistableKey(["wards"])).toBe(true);
    expect(isPersistableKey(["reports", "defective", null])).toBe(true);
    for (const k of [
      ["me"],
      ["users"],
      ["export-keys"],
      ["equipment", "e1"],
      ["equipment", "e1", "history"],
      ["transactions", "monitor-correction", "t1"],
      ["reports", "print-data"],
      ["standby-text", "d", "night"],
      ["system-update"],
    ]) {
      expect(isPersistableKey(k), JSON.stringify(k)).toBe(false);
    }
  });

  it("never dehydrates a query whose data contains an HN, or non-allowlisted queries", () => {
    const qc = new QueryClient();
    fill(qc, ["monitor-events", "dispatch"], {
      pages: [{ items: [{ id: "t1", has_hn: true }] }],
    });
    fill(qc, ["monitor-events", "receipt"], {
      pages: [{ items: [{ id: "t2", hn: "1234567" }] }],
    });
    fill(qc, ["users"], [{ id: "u1" }]);
    fill(qc, ["export-keys"], [{ id: "k1", name: "key" }]);
    const state = dehydrate(qc, { shouldDehydrateQuery: shouldPersistQuery });
    const keys = state.queries.map((q) => q.queryKey[1] ?? q.queryKey[0]);
    expect(keys).toEqual(["dispatch"]);
    expect(JSON.stringify(state)).not.toContain("1234567");
  });

  it("logout clears the persisted cache and the in-memory cache", async () => {
    localStorage.setItem(
      PERSIST_KEY,
      JSON.stringify({ clientState: { queries: [{}] } }),
    );
    queryClient.setQueryData(["wards"], [{ id: "w1" }]);
    useAuthStore.getState().logout();
    await whenLogoutWipeDone();
    expect(localStorage.getItem(PERSIST_KEY)).toBeNull();
    expect(queryClient.getQueryData(["wards"])).toBeUndefined();
    expect(() => clearPersistedQueryCache()).not.toThrow();
  });
});

describe("cached data renders without a loading screen", () => {
  it("shows cached equipment immediately, with only a subtle updating hint", async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    qc.setQueryData(
      ["equipment", "search", "", "", "", "", false, false],
      {
        pages: [
          {
            items: [
              {
                id: "e1",
                equipment_name: "Cached Pump",
                status: "available_at_pool",
                equipment_source: "pool",
              },
            ],
            next_cursor: null,
            total: 1,
          },
        ],
        pageParams: [null],
      },
      { updatedAt: 1 },
    ); // stale -> background refetch
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <EquipmentListPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText("Cached Pump")).toBeTruthy();
    expect(screen.queryByTestId("skeleton-group")).toBeNull();
    expect(await screen.findByText("กำลังอัปเดต…")).toBeTruthy();
  });
});
