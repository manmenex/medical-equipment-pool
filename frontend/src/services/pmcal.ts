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
  reschedule?: PmcalCurrentReschedule | null;
  reschedule_count?: number;
}

export type RescheduleReason = "vendor" | "bme" | "department" | "no_po" | "not_found" | "other";

export const RESCHEDULE_REASONS: [RescheduleReason, string][] = [
  ["vendor", "ช่าง/Vendor เลื่อน"],
  ["bme", "BME เลื่อน"],
  ["department", "แผนกเลื่อน"],
  ["no_po", "PO ไม่ออก"],
  ["not_found", "หาเครื่องไม่เจอ/ส่งซ่อม"],
  ["other", "อื่นๆ"],
];

export const reasonLabel = (r: RescheduleReason) => RESCHEDULE_REASONS.find(([k]) => k === r)?.[1] ?? r;

export interface PmcalCurrentReschedule {
  new_date: string;
  new_time: string | null;
  reason: RescheduleReason;
}

export interface PmcalReschedule extends PmcalCurrentReschedule {
  id: string;
  note: string | null;
  created_by_name: string | null;
  created_at: string;
  cancelled_at: string | null;
  cancelled_by_name: string | null;
  current: boolean;
}

export interface PmcalRescheduleInput {
  new_date: string;
  new_time?: string;
  reason: RescheduleReason;
  note?: string;
}

export async function fetchPmcalReschedules(jobId: string): Promise<PmcalReschedule[]> {
  return (await api.get<PmcalReschedule[]>(`/pmcal/jobs/${jobId}/reschedules`)).data;
}

export async function addPmcalReschedule(jobId: string, body: PmcalRescheduleInput): Promise<PmcalReschedule[]> {
  return (await api.post<PmcalReschedule[]>(`/pmcal/jobs/${jobId}/reschedules`, body)).data;
}

export async function cancelPmcalReschedule(id: string): Promise<PmcalReschedule[]> {
  return (await api.post<PmcalReschedule[]>(`/pmcal/reschedules/${id}/cancel`)).data;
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

export interface PmcalCounts {
  total: number;
  done: number;
  overdue: number;
  due: number;
}
export interface PmcalDepartmentCount extends PmcalCounts {
  department: string | null;
}
export interface PmcalDayCount extends PmcalCounts {
  day: string;
  kind: PmcalKind;
}

export async function fetchPmcalByDepartment(filters: PmcalFilters): Promise<PmcalDepartmentCount[]> {
  return (await api.get<PmcalDepartmentCount[]>("/pmcal/by-department", { params: clean(filters) })).data;
}

/** month = "YYYY-MM"; the month sets the plan date window, so plan_from/plan_to are dropped. */
export async function fetchPmcalCalendar(month: string, filters: PmcalFilters): Promise<PmcalDayCount[]> {
  const { plan_from: _f, plan_to: _t, ...rest } = filters;
  return (await api.get<PmcalDayCount[]>("/pmcal/calendar", { params: { ...clean(rest), month } })).data;
}

export async function downloadPmcalCsv(filters: PmcalFilters): Promise<void> {
  return downloadPmcalExport(filters, "csv");
}

export async function downloadPmcalExport(filters: PmcalFilters, format: "csv" | "xlsx"): Promise<void> {
  const resp = await api.get("/pmcal/jobs/export", { params: { ...clean(filters), format }, responseType: "blob" });
  const url = URL.createObjectURL(resp.data as Blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `pmcal.${format}`;
  a.click();
  URL.revokeObjectURL(url);
}
