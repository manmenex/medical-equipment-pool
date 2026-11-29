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

export function statusHistoryReasonLabel(reason: string): string {
  return REASON_LABELS[reason.trim()] ?? reason;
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
