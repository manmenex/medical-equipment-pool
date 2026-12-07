// Monitor date-range selector: presets, custom-range validation and the
// per-session remembered choice. Business dates are Bangkok shift-anchored
// (08:00 cut), matching the backend.

export type RangePreset = "today" | "2d" | "7d" | "30d" | "custom";

export interface MonitorRangeChoice {
  preset: RangePreset;
  /** Only used when preset === "custom" (YYYY-MM-DD). */
  from: string;
  to: string;
}

/** Same cap as the backend (`MAX_RANGE_DAYS`), inclusive of both ends. */
export const MAX_RANGE_DAYS = 92;
export const DEFAULT_PRESET: RangePreset = "2d";

export const PRESETS: { value: RangePreset; label: string; days?: number }[] = [
  { value: "today", label: "วันนี้", days: 1 },
  { value: "2d", label: "2 วัน", days: 2 },
  { value: "7d", label: "7 วัน", days: 7 },
  { value: "30d", label: "30 วัน", days: 30 },
  { value: "custom", label: "กำหนดเอง" },
];

const DAY_MS = 24 * 3600_000;

function iso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Current business date (Bangkok, shift-start anchored: 08:00 cut). */
export function currentBusinessDate(now: Date = new Date()): string {
  return iso(now.getTime() + 7 * 3600_000 - 8 * 3600_000);
}

/** Inclusive number of days from..to (NaN when either is not a date). */
export function spanDays(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / DAY_MS) + 1;
}

/** Error text for a custom range, or null when it is usable. */
export function customRangeError(from: string, to: string): string | null {
  if (!from || !to) return "เลือกวันที่เริ่มต้นและวันที่สิ้นสุด";
  const n = spanDays(from, to);
  if (Number.isNaN(n)) return "รูปแบบวันที่ไม่ถูกต้อง";
  if (n < 1) return "วันที่เริ่มต้นต้องไม่หลังวันที่สิ้นสุด";
  if (n > MAX_RANGE_DAYS) return `เลือกช่วงได้ไม่เกิน ${MAX_RANGE_DAYS} วัน (เลือกไว้ ${n} วัน)`;
  return null;
}

/** The from/to business dates to request, or null when a custom range is invalid. */
export function resolveRange(
  choice: MonitorRangeChoice,
  now: Date = new Date(),
): { from: string; to: string } | null {
  if (choice.preset === "custom") {
    return customRangeError(choice.from, choice.to) ? null : { from: choice.from, to: choice.to };
  }
  const days = PRESETS.find((p) => p.value === choice.preset)?.days ?? 2;
  const to = currentBusinessDate(now);
  const from = iso(Date.parse(`${to}T00:00:00Z`) - (days - 1) * DAY_MS);
  return { from, to };
}

const STORAGE_KEY = "monitor-range";

export function defaultChoice(now: Date = new Date()): MonitorRangeChoice {
  const today = currentBusinessDate(now);
  return { preset: DEFAULT_PRESET, from: today, to: today };
}

/** Remembered choice for this browser session; never throws. */
export function loadChoice(now: Date = new Date()): MonitorRangeChoice {
  const fallback = defaultChoice(now);
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const v = JSON.parse(raw) as Partial<MonitorRangeChoice>;
    if (!PRESETS.some((p) => p.value === v.preset)) return fallback;
    const c: MonitorRangeChoice = {
      preset: v.preset as RangePreset,
      from: typeof v.from === "string" ? v.from : fallback.from,
      to: typeof v.to === "string" ? v.to : fallback.to,
    };
    // A stored custom range that is no longer valid falls back to the default.
    if (c.preset === "custom" && customRangeError(c.from, c.to)) return fallback;
    return c;
  } catch {
    return fallback;
  }
}

export function saveChoice(choice: MonitorRangeChoice): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(choice));
  } catch {
    // storage unavailable (private mode / blocked): the choice just is not remembered
  }
}
