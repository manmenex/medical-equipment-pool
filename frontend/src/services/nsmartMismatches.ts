import { api } from "@/services/api";

// D42: read-only list of N Smart vs MEP mismatches reported by the external tool. No HN.
export type MismatchKind = "nsmart_lent_mep_returned" | "mep_out_nsmart_not_lent" | "ward_differs";

export interface NsmartMismatchRow {
  bcm_code: string;
  kind: MismatchKind | string;
  nsmart_dept: string | null;
  nsmart_order: string | null;
  nsmart_borrowed_at: string | null;
  equipment_id: string | null;
  equipment_name: string | null;
  mep_status: string | null;
  mep_open_dispatch: boolean;
  mep_ward: string | null;
  maybe_resolved: boolean;
}

export interface NsmartMismatches {
  has_snapshot: boolean;
  snapshot_at: string | null;
  received_at: string | null;
  age_minutes: number | null;
  stale: boolean;
  total: number;
  items: NsmartMismatchRow[];
}

export async function fetchNsmartMismatches(): Promise<NsmartMismatches> {
  return (await api.get<NsmartMismatches>("/reports/nsmart-mismatches")).data;
}
