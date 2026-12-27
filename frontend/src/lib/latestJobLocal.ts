import { currentBusinessDate, currentShift } from "@/utils/shift";

// Owner 2026-12-21: offline fallback for the "งานล่าสุด" bar -- the last job this user
// submitted on this device. Keyed by user id; wiped on logout. Ward + contact name only.
export type LatestJobKind = "dispatch" | "receipt";
export interface LatestJobLocal {
  ward_id: string;
  ward_name: string;
  contact_name: string | null;
  at: string;
}

const PREFIX = "mep-latest-job:";
const key = (userId: string, kind: LatestJobKind) => `${PREFIX}${userId}:${kind}`;

export function saveLatestJobLocal(userId: string | undefined, kind: LatestJobKind, job: Omit<LatestJobLocal, "at">, now = new Date()): void {
  if (!userId) return;
  try {
    localStorage.setItem(key(userId, kind), JSON.stringify({ ...job, at: now.toISOString() }));
  } catch {
    /* storage unavailable */
  }
}

/** The saved job, only while it belongs to the current business date + shift. */
export function readLatestJobLocal(userId: string | undefined, kind: LatestJobKind, now = new Date()): LatestJobLocal | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(key(userId, kind));
    if (!raw) return null;
    const j = JSON.parse(raw) as LatestJobLocal;
    const at = new Date(j.at);
    if (!j.ward_id || Number.isNaN(at.getTime())) return null;
    if (currentShift(at) !== currentShift(now) || currentBusinessDate(at) !== currentBusinessDate(now)) return null;
    return j;
  } catch {
    return null;
  }
}

export function clearLatestJobLocal(): void {
  try {
    const rm: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX)) rm.push(k);
    }
    rm.forEach((k) => localStorage.removeItem(k));
  } catch {
    /* ignore */
  }
}
