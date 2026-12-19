import { describe, expect, it } from "vitest";

import { bangkokDateToIso, dismissedMetaLine, resultCodeShortLabel, sinceForWindow } from "@/utils/syncReviewLabels";

describe("resultCodeShortLabel", () => {
  it("maps known codes and falls back to the raw code", () => {
    expect(resultCodeShortLabel("EQUIPMENT_NOT_AVAILABLE")).toBe("เครื่องไม่อยู่ในคลังตอนเบิก");
    expect(resultCodeShortLabel("TRANSACTION_ALREADY_RETURNED")).toBe("รับคืนซ้ำ (รับคืนไปแล้ว)");
    expect(resultCodeShortLabel("DISPATCH_STATUS_WARNING")).toBe("เบิกเครื่องที่มีคำเตือนสถานะ");
    expect(resultCodeShortLabel("BRAND_NEW")).toBe("BRAND_NEW");
  });
});

describe("sinceForWindow (Bangkok day)", () => {
  // 2026-11-29 20:00Z is 2026-11-30 03:00 in Bangkok.
  const now = new Date("2026-11-29T20:00:00Z");
  it("computes each window", () => {
    expect(sinceForWindow("1h", now)).toBe("2026-11-29T19:00:00.000Z");
    expect(sinceForWindow("7d", now)).toBe("2026-11-22T20:00:00.000Z");
    expect(sinceForWindow("today", now)).toBe("2026-11-29T17:00:00.000Z");
    expect(sinceForWindow("all", now)).toBeUndefined();
  });
  it("converts a Bangkok date to its local midnight", () => {
    expect(bangkokDateToIso("2026-11-30")).toBe("2026-11-29T17:00:00.000Z");
    expect(bangkokDateToIso("")).toBeUndefined();
  });
});

describe("dismissedMetaLine", () => {
  it("shows who, when and why", () => {
    expect(dismissedMetaLine("สมหญิง", "29/11/2569 10:00", "not_real")).toBe(
      "ปิดโดย สมหญิง · 29/11/2569 10:00 · ไม่ใช่รายการจริง",
    );
    expect(dismissedMetaLine(null, "-", null)).toBe("ปิดโดย - · - · -");
  });
});
