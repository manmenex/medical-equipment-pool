import { api } from "@/services/api";

export interface QuickPresets {
  ward_ids: string[];
  correction_reasons: string[];
}

export const DEFAULT_CORRECTION_REASONS = ["เสีย", "มีปัญหา", "ผิดเครื่อง", "คีย์ผิด"];
export const MAX_PRESET_ITEMS = 30;
export const MAX_REASON_LENGTH = 40;

export async function fetchQuickPresets(): Promise<QuickPresets> {
  return (await api.get<QuickPresets>("/settings/quick-presets")).data;
}

/** Admin only. Omitted sections are left unchanged by the server. */
export async function saveQuickPresets(p: Partial<QuickPresets>): Promise<QuickPresets> {
  return (await api.put<QuickPresets>("/settings/quick-presets", p)).data;
}
