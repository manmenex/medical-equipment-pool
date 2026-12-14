import { searchCachedBcm, stripBcmPrefix } from "@/offline/localOps";
import { searchBcmSuggestions } from "@/services/equipment";
import type { BcmSuggestion } from "@/types";

/** Widest page the BCM search allows, so an exact code is never cut off by longer partial matches. */
const LOOKUP_LIMIT = 20;

function bcmBody(code: string): string {
  return stripBcmPrefix(code).toUpperCase();
}

/**
 * Picks the device whose BCM Code is exactly the scanned/typed text, or null.
 *
 * The search behind it is a substring search (for the suggestion list), so its results can hold
 * other devices: a scan of "BCM03206" must never be accepted as BCM03203 or any other near code.
 * Only two forms count as the same code:
 * - the same code, with or without the "BCM" prefix, any letter case ("bcm03206" = "BCM03206");
 * - an all-digit body with its leading zeros left off ("3206" = "BCM03206"), when exactly one
 *   device matches that way.
 * Anything else, including a single partial match, is "not found".
 */
export function pickExactBcm(list: BcmSuggestion[], text: string): BcmSuggestion | null {
  const q = bcmBody(text);
  if (!q) return null;
  const exact = list.filter((s) => bcmBody(s.bcm_code) === q);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1 || !/^\d+$/.test(q)) return null;
  const n = q.replace(/^0+(?=\d)/, "");
  const sameNumber = list.filter((s) => {
    const b = bcmBody(s.bcm_code);
    return /^\d+$/.test(b) && b.replace(/^0+(?=\d)/, "") === n;
  });
  return sameNumber.length === 1 ? sameNumber[0] : null;
}

/**
 * Resolves typed or scanner-typed BCM text to one device by exact code only; null when none or ambiguous.
 *
 * Cache first: an exact match in the offline BCM list resolves at once with no network round trip (the caller
 * still reads the device from the server by id, so its state is confirmed there). A cache miss, an ambiguous
 * match or an unreadable cache falls through to the server search, so a freshly added device is still found.
 */
export async function resolveBcmText(text: string, offline: boolean): Promise<BcmSuggestion | null> {
  const q = text.trim();
  if (!q) return null;
  try {
    const cached = pickExactBcm(await searchCachedBcm(q, LOOKUP_LIMIT), q);
    if (cached || offline) return cached;
  } catch (err) {
    if (offline) throw err;
  }
  return pickExactBcm(await searchBcmSuggestions(q, LOOKUP_LIMIT), q);
}

/** True when `code` (a device's BCM Code) is the same code as the typed/scanned `text` under the pickExactBcm rule. */
export function sameBcm(code: string | null | undefined, text: string): boolean {
  if (!code) return false;
  return pickExactBcm([{ id: "", bcm_code: code }], text) !== null;
}

/**
 * Reads the device behind a (possibly cache-resolved) suggestion from the server and checks its BCM Code still is the
 * typed text. A stale cache can map a code to a device that was reassigned: then the server search decides, and
 * null (not found) is returned when no device holds that exact code.
 */
export async function fetchEquipmentForBcm<T extends { bcm_code?: string | null }>(
  text: string,
  s: BcmSuggestion,
  fetchById: (id: string) => Promise<T>,
): Promise<T | null> {
  const eq = await fetchById(s.id);
  if (sameBcm(eq.bcm_code, text)) return eq;
  const fresh = pickExactBcm(await searchBcmSuggestions(text.trim(), LOOKUP_LIMIT), text);
  if (!fresh || fresh.id === s.id) return null;
  const eq2 = await fetchById(fresh.id);
  return sameBcm(eq2.bcm_code, text) ? eq2 : null;
}
