import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

import "@testing-library/jest-dom/vitest";

// @testing-library/react's automatic-cleanup registration only fires when
// it detects a global `afterEach` (e.g. Jest, or Vitest with `globals:
// true`). This project intentionally keeps `globals: false` (explicit
// imports everywhere else in this codebase) -- cleanup is registered
// explicitly here instead, so a leftover DOM tree from one test can never
// leak into the next (e.g. a duplicate "same text" match).
afterEach(() => {
  cleanup();
});

// Shared quick presets are fetched by the ward picker and the correction menu;
// never hit the network from tests. Individual tests override via vi.mocked(...).
vi.mock("@/services/quickPresets", async () => {
  const actual = await vi.importActual<typeof import("@/services/quickPresets")>("@/services/quickPresets");
  return {
    ...actual,
    fetchQuickPresets: vi.fn(async () => ({ ward_ids: [], correction_reasons: actual.DEFAULT_CORRECTION_REASONS })),
    saveQuickPresets: vi.fn(async (p: Record<string, unknown>) => ({
      ward_ids: [],
      correction_reasons: actual.DEFAULT_CORRECTION_REASONS,
      ...p,
    })),
  };
});
