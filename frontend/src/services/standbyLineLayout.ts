import { api } from "@/services/api";
import type { StandbyCutoff } from "@/services/standbySummary";

// D62: the calling user's own Standby LINE layout (per cut-off). Backend is the authority.
export type LayoutItem =
  | { type: "ward"; ward_key: string; ward_id?: string | null; label?: string | null; visible: boolean; default_label?: string | null }
  | {
      type: "builtin";
      key: string;
      label?: string | null;
      label2?: string | null;
      visible: boolean;
      default_label?: string | null;
    }
  | { type: "category"; category_id: string; measure: "available" | "out"; label?: string | null; visible: boolean }
  | { type: "text"; text: string; visible: boolean };

export interface LineLayout {
  cutoff: StandbyCutoff;
  is_default: boolean;
  layout: LayoutItem[];
}

export async function fetchLineLayout(cutoff: StandbyCutoff): Promise<LineLayout> {
  return (await api.get<LineLayout>("/standby-summary/layout", { params: { cutoff } })).data;
}

/** Drops read-only helper fields before sending. */
export function cleanLayout(items: LayoutItem[]): LayoutItem[] {
  return items.map((it) => {
    const { default_label: _d, ...rest } = it as LayoutItem & { default_label?: string | null };
    const out = { ...rest } as Record<string, unknown>;
    if ("label" in out && !out.label) out.label = null;
    if ("label2" in out && !out.label2) out.label2 = null;
    return out as unknown as LayoutItem;
  });
}

export async function saveLineLayout(cutoff: StandbyCutoff, items: LayoutItem[]): Promise<LineLayout> {
  return (await api.put<LineLayout>("/standby-summary/layout", { cutoff, layout: cleanLayout(items) })).data;
}

export async function resetLineLayout(cutoff: StandbyCutoff): Promise<LineLayout> {
  return (await api.delete<LineLayout>("/standby-summary/layout", { params: { cutoff } })).data;
}

export async function previewLineLayout(date: string, cutoff: StandbyCutoff, items: LayoutItem[]): Promise<string> {
  const resp = await api.post<string>(
    "/standby-summary/layout/preview",
    { date, cutoff, layout: cleanLayout(items) },
    { responseType: "text", transformResponse: (d) => d },
  );
  return resp.data;
}
