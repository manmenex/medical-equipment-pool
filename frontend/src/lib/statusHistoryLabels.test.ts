import { describe, expect, it } from "vitest";

import { statusHistoryReasonLabel, statusHistoryStatusLabel, statusHistoryTransition } from "@/lib/statusHistoryLabels";

describe("statusHistoryLabels", () => {
  it("labels states in Thai, with ward name for issued_to_ward", () => {
    expect(statusHistoryStatusLabel("available_at_pool")).toBe("พร้อมใช้งาน");
    expect(statusHistoryStatusLabel("unavailable_defective")).toBe("ไม่พร้อมใช้งาน");
    expect(statusHistoryStatusLabel("decommissioned")).toBe("ปลดระวางถาวร");
    expect(statusHistoryStatusLabel("issued_to_ward", "Ward A")).toBe("ส่งให้ Ward A");
    expect(statusHistoryStatusLabel("issued_to_ward", null)).toBe("ส่งให้ Ward");
    expect(statusHistoryStatusLabel("mystery")).toBe("mystery");
  });

  it("builds transitions", () => {
    const t = statusHistoryTransition({
      id: "1",
      from_status: null,
      to_status: "issued_to_ward",
      reason: null,
      changed_at: "",
      ward_name: "ICU",
    });
    expect(t).toEqual({ from: "ใหม่", to: "ส่งให้ ICU" });
  });

  it("translates known reasons and falls back to raw text", () => {
    expect(statusHistoryReasonLabel("Dispatched")).toBe("เบิกจ่าย");
    expect(statusHistoryReasonLabel("Returned as usable")).toBe("รับคืน (ใช้งานได้)");
    expect(statusHistoryReasonLabel("Returned as defective")).toBe("รับคืน (ชำรุด)");
    expect(statusHistoryReasonLabel("Correction: dispatch voided")).toBe("แก้ไข: ยกเลิกการเบิก");
    expect(statusHistoryReasonLabel("Correction: receipt voided")).toBe("แก้ไข: ยกเลิกการรับคืน");
    expect(statusHistoryReasonLabel("Re-dispatched")).toBe("เบิกจ่ายซ้ำ");
    expect(statusHistoryReasonLabel("something else")).toBe("something else");
    // D41: a defective receipt carries its reason after the fixed prefix.
    expect(statusHistoryReasonLabel("Returned as defective: จอแตก/หน้าจอเสีย")).toBe("รับคืน (ชำรุด): จอแตก/หน้าจอเสีย");
  });
});
