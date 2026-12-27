import { describe, expect, it } from "vitest";

import { acceptConfirmed } from "@/components/QRScanner";

describe("acceptConfirmed (Owner 2026-12-14: 3206 once read as 3203)", () => {
  it("never accepts a code seen in only one frame", () => {
    expect(acceptConfirmed(new Set(), ["BCM03203"]).emit).toEqual([]);
  });
  it("accepts a code read in two consecutive frames", () => {
    const first = acceptConfirmed(new Set(), ["BCM03206"]);
    expect(acceptConfirmed(first.next, ["BCM03206"]).emit).toEqual(["BCM03206"]);
  });
  it("a one-frame misread between good frames is dropped", () => {
    let s = acceptConfirmed(new Set(), ["BCM03206"]).next;
    const bad = acceptConfirmed(s, ["BCM03203"]);
    expect(bad.emit).toEqual([]);
    s = bad.next;
    expect(acceptConfirmed(s, ["BCM03206"]).emit).toEqual([]);
  });
});
