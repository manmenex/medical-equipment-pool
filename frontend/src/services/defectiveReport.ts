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

export async function fetchDefective(categoryId?: string): Promise<DefectiveReport> {
  return (await api.get<DefectiveReport>("/reports/defective", { params: { category_id: categoryId || undefined } }))
    .data;
}
