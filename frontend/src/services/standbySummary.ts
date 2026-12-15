import { api } from "@/services/api";

// Roadmap PR34 (D16): standby summary. Pool staff + admin only (backend
// enforced). No patient data: only counts. Cut-offs: night = 08:00, day = 20:00
// (Asia/Bangkok) on the chosen date.
export type StandbyCutoff = "night" | "day";

export interface StandbyField {
  key: string;
  label: string;
  system_value: number | null;
  override_value: number | null;
  effective_value: number | null;
  mode?: string | null;
  treatment?: string | null;
  // D62: the ward row's first ward id (layout lines follow it across renames).
  ward_id?: string | null;
}

export interface StandbyBaseline {
  chargers: number | null;
  clamps: number | null;
  set_at: string | null;
}

export interface StandbySummary {
  date: string;
  cutoff: StandbyCutoff;
  cutoff_at: string;
  business_day_start: string;
  infusion: {
    categories: string[];
    wards: StandbyField[];
    bme_devices: StandbyField;
    chargers: StandbyField;
    clamps: StandbyField;
    ready: StandbyField;
    baseline: StandbyBaseline;
  };
  pneumatic: { categories: string[]; in_use: StandbyField; returned: StandbyField };
  // D35: N Smart loan counts (optional so older payloads still type-check).
  loans?: { type: string; value: number | null; from_nsmart: boolean }[];
  nsmart?: { used: boolean; reported_at: string | null; stale_reported_at: string | null; source_text: string };
  approximations: string[];
}

export async function fetchStandbySummary(date: string, cutoff: StandbyCutoff): Promise<StandbySummary> {
  const resp = await api.get<StandbySummary>("/standby-summary", { params: { date, cutoff } });
  return resp.data;
}

export async function fetchStandbyText(date: string, cutoff: StandbyCutoff): Promise<string> {
  const resp = await api.get<string>("/standby-summary/text", {
    params: { date, cutoff },
    responseType: "text",
    transformResponse: (data) => data,
  });
  return resp.data;
}

/** `value: null` removes the edit so the system value applies again. */
export async function saveStandbyOverride(
  date: string,
  cutoff: StandbyCutoff,
  fieldKey: string,
  value: number | null,
): Promise<StandbySummary> {
  const resp = await api.put<StandbySummary>("/standby-summary/overrides", {
    date,
    cutoff,
    field_key: fieldKey,
    value,
  });
  return resp.data;
}

export async function saveStandbyBaseline(chargers: number, clamps: number): Promise<StandbyBaseline> {
  const resp = await api.put<StandbyBaseline>("/standby-summary/baseline", {
    category_role: "infusion",
    chargers,
    clamps,
  });
  return resp.data;
}

/**
 * Ward row keys hidden from one cut-off's LINE text (D40: Night and Day keep separate
 * selections; Excel values unaffected).
 */
export async function fetchStandbyLineWards(cutoff: StandbyCutoff): Promise<string[]> {
  const resp = await api.get<{ excluded_ward_ids: string[] }>("/settings/standby-line-wards", { params: { cutoff } });
  return resp.data.excluded_ward_ids;
}

/** Pool staff and administrators. Saves the selection of this cut-off only. */
export async function saveStandbyLineWards(cutoff: StandbyCutoff, excluded: string[]): Promise<string[]> {
  const resp = await api.put<{ excluded_ward_ids: string[] }>("/settings/standby-line-wards", {
    cutoff,
    excluded_ward_ids: excluded,
  });
  return resp.data.excluded_ward_ids;
}
