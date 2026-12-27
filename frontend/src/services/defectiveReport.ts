import { api } from "@/services/api";

// Read-only list of devices currently defective ("ไม่พร้อมใช้งาน"). No HN.
export interface DefectiveRow {
  equipment_id: string;
  bcm_code: string | null;
  equipment_name: string;
  category: string | null;
  brand: string | null;
  model: string | null;
  source_badge: string | null;
  transaction_no: string | null;
  received_at: string | null;
  receipt_ward: string | null;
  dispatch_ward: string | null;
  receiver: string | null;
  notes: string | null;
  days_since: number | null;
  // D41: why, when and by whom it was marked defective (receipt or manual mark).
  defect_reason: string | null;
  marked_at: string | null;
  marked_by: string | null;
  source: "receipt" | "manual" | null;
}

export interface DefectiveReport {
  total: number;
  items: DefectiveRow[];
}

// Read-only defective history: one row per defective episode (became defective ->
// usable again / decommissioned / still defective). Built from status history +
// receipts; no repair tracking, no HN.
export interface DefectiveHistoryRow {
  equipment_id: string;
  bcm_code: string | null;
  equipment_name: string;
  category: string | null;
  brand: string | null;
  model: string | null;
  source_badge: string | null;
  defect_started_at: string | null;
  defect_source: "receipt" | "manual" | "unknown";
  defect_reason: string | null;
  marked_by: string | null;
  transaction_no: string | null;
  receipt_ward: string | null;
  dispatch_ward: string | null;
  ended_at: string | null;
  end_kind: "usable" | "decommissioned" | "dispatched" | "ongoing" | "unknown";
  fix_note: string | null;
  ended_by: string | null;
  duration_days: number | null;
  ongoing: boolean;
}

export interface DefectiveHistory {
  total: number;
  items: DefectiveHistoryRow[];
}

export interface DefectiveHistoryFilters {
  categoryId?: string;
  equipmentId?: string;
  bcm?: string;
  dateFrom?: string;
  dateTo?: string;
}

export async function fetchDefectiveHistory(f: DefectiveHistoryFilters = {}): Promise<DefectiveHistory> {
  return (
    await api.get<DefectiveHistory>("/reports/defective/history", {
      params: {
        category_id: f.categoryId || undefined,
        equipment_id: f.equipmentId || undefined,
        bcm: f.bcm || undefined,
        date_from: f.dateFrom || undefined,
        date_to: f.dateTo || undefined,
      },
    })
  ).data;
}

export async function fetchDefective(categoryId?: string): Promise<DefectiveReport> {
  return (await api.get<DefectiveReport>("/reports/defective", { params: { category_id: categoryId || undefined } }))
    .data;
}
