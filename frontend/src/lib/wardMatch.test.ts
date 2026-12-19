import { describe, expect, it } from "vitest";

import { normalizeWardText, rankWards, scoreWard, SCORE } from "@/lib/wardMatch";

const w = (id: string, name: string, code = id) => ({ id, name, code });
const WARDS = [w("a", "Ward 11A", "W11A"), w("b", "Ward 1", "W1"), w("c", "ICU", "ICU"), w("d", "วอร์ด 7B", "W7B"), w("e", "หอผู้ป่วยหนัก", "CCU")];
const ids = (q: string) => rankWards(WARDS, q).map((x) => x.id);

describe("wardMatch", () => {
  it("normalizes case, spaces and punctuation", () => {
    expect(normalizeWardText(" Ward-11 (A) ")).toBe("ward11a");
  });
  it("is case-insensitive", () => expect(ids("icu")).toEqual(["c"]));
  it("matches w11 / W 11 / ward 11 to Ward 11A", () => {
    for (const q of ["w11", "W 11", "ward 11", "วอร์ด11"]) expect(ids(q)[0]).toBe("a");
  });
  it("treats วอร์ด and ward as equivalent prefixes", () => {
    expect(ids("ward 7")).toContain("d");
    expect(ids("วอร์ด 7")).toContain("d");
    expect(ids("w7b")[0]).toBe("d");
  });
  it("digit tokens do not match inside longer numbers", () => {
    expect(ids("w 1")[0]).toBe("b");
    expect(scoreWard(WARDS[1], "w 11")).toBe(0);
  });
  it("matches Thai substrings", () => expect(ids("ผู้ป่วย")).toEqual(["e"]));
  it("ranks exact > prefix > token > substring > fuzzy", () => {
    const list = [w("fz", "Cardiac Unit"), w("sub", "Pre Ward"), w("tok", "Unit 5 West"), w("pre", "Ward 55"), w("ex", "Ward 5")];
    const order = rankWards(list, "ward 5").map((x) => x.id);
    expect(order.indexOf("ex")).toBeLessThan(order.indexOf("pre"));
    expect(order.indexOf("pre")).toBeLessThan(order.indexOf("tok"));
    expect(scoreWard(w("x", "Cardiac Unit"), "cdu")).toBe(SCORE.fuzzy);
  });
  it("empty query returns all in order, respecting limit", () => {
    expect(rankWards(WARDS, "  ").map((x) => x.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(rankWards(WARDS, "", 2)).toHaveLength(2);
  });
  it("returns nothing for unrelated text", () => expect(ids("zzzz")).toEqual([]));
});
