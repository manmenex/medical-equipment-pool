import { api } from "@/services/api";
import type { UiPreferences } from "@/lib/theme";

export async function fetchPreferences(): Promise<UiPreferences> {
  const resp = await api.get<UiPreferences>("/me/preferences");
  return resp.data;
}

/** Replaces the caller's theme; `{}` resets it. */
export async function savePreferences(p: UiPreferences): Promise<UiPreferences> {
  const body = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null && v !== undefined));
  const resp = await api.put<UiPreferences>("/me/preferences", body);
  return resp.data;
}

export type ServerFont = { thai: string | null; latin: string | null; weight: number };

/** The caller's saved device font, or null when none is saved. */
export async function fetchFontPreference(): Promise<ServerFont | null> {
  const resp = await api.get<{ font?: ServerFont | null }>("/me/preferences");
  return resp.data.font ?? null;
}

/** Saves (or, with null, clears) the font; the theme is left untouched. */
export async function saveFontPreference(font: ServerFont | null): Promise<void> {
  await api.put("/me/preferences", { font });
}
