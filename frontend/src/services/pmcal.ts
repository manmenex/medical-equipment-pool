import { api } from "@/services/api";

// D51/D52 (PM/CAL PR3): read-only view of the PM/CAL mirror synced from N Smart. No patient data.
export type PmcalKind = "PM" | "CAL";
export type PmcalState = "done" | "overdue" | "due";

export interface PmcalJob {
  id: string;
  kind: PmcalKind;
  work_order: string;
  item_no: string | null;
  bcm_code: string | null;
  equipment_name: string | null;
  department: string | null;
  brand: string | null;
  model: string | null;
  serial_number: string | null;
  risk_level: string | null;
  job_type: string | null;
  vendor: string | null;
  team: string | null;
  frequency_months: number | null;
  plan_date: string | null;
  complete_date: string | null;
  job_status: string | null;
  result: string | null;
  has_attachment: boolean | null;
  pmcal_year: number | null;
  state: PmcalState;
  pool_equipment_id: string | null;
  synced_at: string;
}

export interface PmcalJobPage {
  items: PmcalJob[];
  total: number;
  last_synced_at: string | null;
}

export interface PmcalKindSummary {
  kind: PmcalKind;
  total: number;
  done: number;
  overdue: number;
  due: number;
  due_this_month: number;
}

export interface PmcalSummary {
  kinds: PmcalKindSummary[];
  departments: string[];
  years: number[];
  last_synced_at: string | null;
}

export interface PmcalFilters {
  kind?: PmcalKind;
  state?: PmcalState;
  department?: string;
  q?: string;
  year?: number;
  plan_from?: string;
  plan_to?: string;
}

const clean = (f: PmcalFilters) =>
  Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== ""));

export async function fetchPmcalJobs(filters: PmcalFilters, offset = 0, limit = 50): Promise<PmcalJobPage> {
  return (await api.get<PmcalJobPage>("/pmcal/jobs", { params: { ...clean(filters), offset, limit } })).data;
}

export async function fetchPmcalSummary(year?: number, department?: string): Promise<PmcalSummary> {
  return (await api.get<PmcalSummary>("/pmcal/summary", { params: clean({ year, department }) })).data;
}

export async function downloadPmcalCsv(filters: PmcalFilters): Promise<void> {
  const resp = await api.get("/pmcal/jobs/export", { params: clean(filters), responseType: "blob" });
  const url = URL.createObjectURL(resp.data as Blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "pmcal.csv";
  a.click();
  URL.revokeObjectURL(url);
}
