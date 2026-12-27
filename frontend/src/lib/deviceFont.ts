// Per-device font preference (localStorage only; never sent to the server).
// Fonts are optional, self-hosted under /fonts/<dir>/ and are NOT precached:
// @font-face rules are injected only for the selected families, so the
// browser downloads a file only when text actually uses it. When a file
// cannot load (offline), the stack falls through to the default font.

export type FontInfo = { name: string; dir: string; weights: number[] };

export const FONT_FAMILIES: FontInfo[] = [
  { name: "Prompt", dir: "Prompt", weights: [100, 200, 300, 400, 500, 600, 700, 800, 900] },
  { name: "Sarabun", dir: "Sarabun", weights: [100, 200, 300, 400, 500, 600, 700, 800] },
  { name: "Kanit", dir: "Kanit", weights: [100, 200, 300, 400, 500, 600, 700, 800, 900] },
  { name: "Mitr", dir: "Mitr", weights: [200, 300, 400, 500, 600, 700] },
  { name: "Itim", dir: "Itim", weights: [400] },
  { name: "Mali", dir: "Mali", weights: [200, 300, 400, 500, 600, 700] },
  { name: "Kodchasan", dir: "Kodchasan", weights: [200, 300, 400, 500, 600, 700] },
  { name: "Maitree", dir: "Maitree", weights: [200, 300, 400, 500, 600, 700] },
  { name: "Trirong", dir: "Trirong", weights: [100, 200, 300, 400, 500, 600, 700, 800, 900] },
  { name: "Srisakdi", dir: "Srisakdi", weights: [400, 700] },
  { name: "Thasadith", dir: "Thasadith", weights: [400, 700] },
  { name: "Sriracha", dir: "Sriracha", weights: [400] },
  { name: "Noto Serif Thai", dir: "Noto_Serif_Thai", weights: [100, 200, 300, 400, 500, 600, 700, 800, 900] },
];
// All bundled families include Thai glyphs.
export const THAI_FAMILIES = FONT_FAMILIES;

export const DEFAULT_STACK = '-apple-system, BlinkMacSystemFont, "Noto Sans Thai", "Segoe UI", sans-serif';
export const THAI_UNICODE_RANGE = "U+0E00-0E7F";
// Everything except Thai, so the Latin alias never shadows the Thai alias.
export const LATIN_UNICODE_RANGE = "U+0000-0DFF, U+0E80-10FFFF";
export const THAI_ALIAS = "MEP Thai";
export const LATIN_ALIAS = "MEP Latin";
export const STYLE_ID = "device-font-style";
export const STORAGE_KEY = "mep.deviceFont.v1";

export type DeviceFont = { thai: string | null; latin: string | null; weight: number };
export const DEFAULT_DEVICE_FONT: DeviceFont = { thai: null, latin: null, weight: 400 };

export function findFamily(name: string | null | undefined): FontInfo | undefined {
  return FONT_FAMILIES.find((f) => f.name === name);
}

/** Body weights allowed for a selection: those every chosen family has. */
export function allowedWeights(thai: string | null, latin: string | null): number[] {
  const sets = [findFamily(thai), findFamily(latin)].filter((f): f is FontInfo => !!f).map((f) => f.weights);
  if (sets.length === 0) return [400];
  return sets.reduce((a, b) => a.filter((w) => b.includes(w)));
}

export function clampWeight(weight: number, allowed: number[]): number {
  if (allowed.includes(weight)) return weight;
  return allowed.reduce((best, w) => (Math.abs(w - weight) < Math.abs(best - weight) ? w : best), allowed[0] ?? 400);
}

export function normalize(raw: unknown): DeviceFont {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const thai = typeof o.thai === "string" && findFamily(o.thai) ? o.thai : null;
  const latin = typeof o.latin === "string" && findFamily(o.latin) ? o.latin : null;
  const w = typeof o.weight === "number" ? o.weight : 400;
  return { thai, latin, weight: clampWeight(w, allowedWeights(thai, latin)) };
}

export function loadDeviceFont(): DeviceFont {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? normalize(JSON.parse(raw)) : { ...DEFAULT_DEVICE_FONT };
  } catch {
    return { ...DEFAULT_DEVICE_FONT };
  }
}

export function saveDeviceFont(pref: DeviceFont): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(pref));
  } catch {
    /* storage unavailable: preference lasts for this page view only */
  }
}

export function clearDeviceFont(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

function faces(info: FontInfo, alias: string, range: string | null): string {
  return info.weights
    .map(
      (w) =>
        `@font-face{font-family:"${alias}";font-style:normal;font-weight:${w};font-display:swap;` +
        `src:url("/fonts/${info.dir}/${info.dir}-${w}.woff2") format("woff2");` +
        (range ? `unicode-range:${range};` : "") +
        "}",
    )
    .join("\n");
}

/** CSS for a preference; empty string means "use the app default". */
export function buildCss(pref: DeviceFont): string {
  const thai = findFamily(pref.thai);
  const latin = findFamily(pref.latin);
  if (!thai && !latin && pref.weight === 400) return "";
  const parts: string[] = [];
  const stack: string[] = [];
  if (latin) {
    parts.push(faces(latin, LATIN_ALIAS, LATIN_UNICODE_RANGE));
    stack.push(`"${LATIN_ALIAS}"`);
  }
  if (thai) {
    parts.push(faces(thai, THAI_ALIAS, THAI_UNICODE_RANGE));
    stack.push(`"${THAI_ALIAS}"`);
  }
  stack.push(DEFAULT_STACK);
  // Screen only: print views keep their own fixed font. Weight is set on
  // body only; headings/labels carry their own explicit weights.
  const decl = `${thai || latin ? `font-family:${stack.join(", ")};` : ""}font-weight:${pref.weight};`;
  parts.push(`@media screen{html body{${decl}}}`);
  return parts.join("\n");
}

/** Inject (or remove) the style element for a preference. */
export function applyDeviceFont(pref: DeviceFont): void {
  if (typeof document === "undefined") return;
  const css = buildCss(pref);
  let el = document.getElementById(STYLE_ID);
  if (!css) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  el.textContent = css;
}
