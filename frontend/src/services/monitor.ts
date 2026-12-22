import { api } from "@/services/api";
import type { Checks, ChecklistKind, Cuffs, EquipmentSource } from "@/types";

// Roadmap PR32 (D9): read-only Monitor feed. Roadmap PR29: only `has_hn` (an indicator);
// the HN is revealed per transaction through revealHn(), never listed here.
export type MonitorKind = "dispatch" | "receipt";

// D28 read-only correction link (derived server-side; no new state).
export interface MonitorCorrectionLink {
  type: "change_device" | "switch_action";
  transaction_id: string;
  equipment_id: string;
  bcm_code: string | null;
  kind: MonitorKind;
}

export interface MonitorEvent {
  id: string;
  kind: MonitorKind;
  event_at: string;
  business_date: string;
  shift: "day" | "night";
  ward: { id: string | null; name: string | null };
  // D37: receipt events only; the ward the device was returned from, present only
  // when it differs from the dispatch ward.
  returned_from_ward?: { id: string | null; name: string | null } | null;
  operator: { id: string | null; full_name: string | null };
  equipment: {
    id: string;
    bcm_code: string | null;
    name: string;
    category: string | null;
    // Roadmap PR33 (D14): source badge (DEMO / ยืม); absent = pool.
    equipment_source?: EquipmentSource;
  };
  receipt_outcome: "usable" | "defective" | null;
  close_reason: string | null;
  // D22: display-only keyer label (sheet-synced rows); preferred over operator name.
  keyer_label?: string | null;
  // Roadmap PR27/PR28: event-side contact name, checklist and outstanding cuffs.
  ward_contact_name?: string | null;
  checklist_kind?: ChecklistKind | null;
  checks?: Checks | null;
  cuffs_outstanding?: Cuffs | null;
  // Roadmap PR29 (D1): `id` (the transaction) has a patient HN recorded.
  has_hn?: boolean;
  // Roadmap PR34 (D15): an open dispatch (HN can still be added if has_hn is false).
  is_open?: boolean;
  // D28: voided dispatch (only listed with include_voided) and correction links.
  voided?: boolean;
  void_reason?: string | null;
  corrected_to?: MonitorCorrectionLink | null;
  corrected_from?: MonitorCorrectionLink | null;
}

export interface MonitorPageResult {
  items: MonitorEvent[];
  next_cursor: string | null;
  // Only the first page carries the count; "load more" pages return null.
  total: number | null;
}

export async function fetchMonitorEvents(params: {
  kind: MonitorKind;
  ward_id?: string;
  q?: string;
  category?: string;
  include_voided?: boolean;
  // Count only: no rows are loaded (cheap total for the other tab's badge).
  count_only?: boolean;
  limit?: number;
  cursor?: string;
  business_date_from?: string;
  business_date_to?: string;
}): Promise<MonitorPageResult> {
  const resp = await api.get<MonitorPageResult>("/monitor/events", { params });
  return resp.data;
}
