import { afterEach, describe, expect, it, vi } from "vitest";

import {
  currentBusinessDate,
  customRangeError,
  loadChoice,
  MAX_RANGE_DAYS,
  resolveRange,
  saveChoice,
} from "@/lib/monitorRange";

// 2026-12-07 10:00 Bangkok = 03:00Z -> business date 2026-12-07 (after the 08:00 cut).
const NOON = new Date("2026-12-07T03:00:00Z");
// 2026-12-07 07:00 Bangkok = 00:00Z -> still business date 2026-12-06.
const EARLY = new Date("2026-12-07T00:00:00Z");

afterEach(() => {
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe("monitorRange", () => {
  it("anchors the business date at the 08:00 Bangkok cut", () => {
    expect(currentBusinessDate(NOON)).toBe("2026-12-07");
    expect(currentBusinessDate(EARLY)).toBe("2026-12-06");
  });

  it("resolves the presets (2 วัน is the previous default)", () => {
    const c = (preset: "today" | "2d" | "7d" | "30d") => resolveRange({ preset, from: "", to: "" }, NOON);
    expect(c("today")).toEqual({ from: "2026-12-07", to: "2026-12-07" });
    expect(c("2d")).toEqual({ from: "2026-12-06", to: "2026-12-07" });
    expect(c("7d")).toEqual({ from: "2026-12-01", to: "2026-12-07" });
    expect(c("30d")).toEqual({ from: "2026-11-08", to: "2026-12-07" });
  });

  it("validates a custom range: order, completeness and the 92-day cap", () => {
    expect(customRangeError("2026-09-07", "2026-12-07")).toBeNull(); // 92 days inclusive
    expect(customRangeError("2026-09-06", "2026-12-07")).toContain(String(MAX_RANGE_DAYS));
    expect(customRangeError("2026-12-08", "2026-12-07")).toMatch(/ต้องไม่หลัง/);
    expect(customRangeError("", "2026-12-07")).toMatch(/เลือก/);
    expect(resolveRange({ preset: "custom", from: "2026-12-08", to: "2026-12-07" }, NOON)).toBeNull();
    expect(resolveRange({ preset: "custom", from: "2026-12-01", to: "2026-12-03" }, NOON)).toEqual({
      from: "2026-12-01",
      to: "2026-12-03",
    });
  });

  it("remembers the choice for the session and ignores bad stored values", () => {
    expect(loadChoice(NOON).preset).toBe("2d");
    saveChoice({ preset: "7d", from: "", to: "" });
    expect(loadChoice(NOON).preset).toBe("7d");
    window.sessionStorage.setItem("monitor-range", "{not json");
    expect(loadChoice(NOON).preset).toBe("2d");
    saveChoice({ preset: "custom", from: "2020-01-01", to: "2026-12-07" }); // too long
    expect(loadChoice(NOON).preset).toBe("2d");
  });

  it("never throws when sessionStorage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(loadChoice(NOON).preset).toBe("2d");
    expect(() => saveChoice({ preset: "30d", from: "", to: "" })).not.toThrow();
  });
});
