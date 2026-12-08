import { STATUS_LABELS } from "@/components/StatusBadge";
import type { EquipmentStatus, EquipmentStatusHistoryItem } from "@/types";

const REASON_LABELS: Record<string, string> = {
  Dispatched: "เบิกจ่าย",
  "Re-dispatched": "เบิกจ่ายซ้ำ",
  "Returned as usable": "รับคืน (ใช้งานได้)",
  "Returned as defective": "รับคืน (ชำรุด)",
  "Correction: dispatch voided": "แก้ไข: ยกเลิกการเบิก",
  "Correction: receipt voided": "แก้ไข: ยกเลิกการรับคืน",
};

// D41: a defective receipt writes "Returned as defective: <reason>".
const DEFECTIVE_RECEIPT_PREFIX = "Returned as defective:";

export function statusHistoryReasonLabel(reason: string): string {
  const r = reason.trim();
  if (r.startsWith(DEFECTIVE_RECEIPT_PREFIX)) {
    return `${REASON_LABELS["Returned as defective"]}: ${r.slice(DEFECTIVE_RECEIPT_PREFIX.length).trim()}`;
  }
  return REASON_LABELS[r] ?? reason;
}

export function statusHistoryStatusLabel(status: string, wardName?: string | null): string {
  if (status === "issued_to_ward") return `ส่งให้ ${wardName || "Ward"}`;
  return STATUS_LABELS[status as EquipmentStatus] ?? status;
}

export function statusHistoryTransition(h: EquipmentStatusHistoryItem): { from: string; to: string } {
  return {
    from: h.from_status ? statusHistoryStatusLabel(h.from_status) : "ใหม่",
    to: statusHistoryStatusLabel(h.to_status, h.ward_name),
  };
}
