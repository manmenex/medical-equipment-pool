import { describe, expect, it } from "vitest";

import { DEFECT_REASON_MAX, defectReasonError, hasReasonChip, toggleReasonChip } from "@/lib/defectReason";

describe("defectReason", () => {
  it("requires a non-blank reason of at most 500 characters", () => {
    expect(defectReasonError("")).toBeTruthy();
    expect(defectReasonError("   ")).toBeTruthy();
    expect(defectReasonError(null)).toBeTruthy();
    expect(defectReasonError("จอแตก")).toBeNull();
    expect(defectReasonError("x".repeat(DEFECT_REASON_MAX))).toBeNull();
    expect(defectReasonError("x".repeat(DEFECT_REASON_MAX + 1))).toMatch(/500/);
  });

  it("toggles a chip into and out of the single reason string, keeping free text", () => {
    let v = toggleReasonChip("", "จอแตก/หน้าจอเสีย");
    expect(v).toBe("จอแตก/หน้าจอเสีย");
    v = toggleReasonChip(`${v}; ตกจากเตียง`, "Alarm/Error");
    expect(v).toBe("จอแตก/หน้าจอเสีย; ตกจากเตียง; Alarm/Error");
    expect(hasReasonChip(v, "Alarm/Error")).toBe(true);
    v = toggleReasonChip(v, "จอแตก/หน้าจอเสีย");
    expect(v).toBe("ตกจากเตียง; Alarm/Error");
    expect(hasReasonChip(v, "จอแตก/หน้าจอเสีย")).toBe(false);
  });
});
