// Ward search matcher (pure). Case-insensitive, ignores spaces/punctuation,
// treats "w" / "ward" / "วอร์ด" as the same prefix, matches digit tokens
// ("W 11" / "w11" finds "Ward 11A"), Thai substrings, and ranks
// exact > prefix > token > substring > fuzzy.

export interface WardLike {
  id: string;
  name: string;
  code: string;
}

export function normalizeWardText(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, "");
}

/** Drops one leading "ward" / "วอร์ด" / "w" so "w11", "ward 11" and "วอร์ด11" share a core. */
export function wardCore(norm: string): string {
  return norm.replace(/^(ward|วอร์ด|w)/u, "");
}

function digitRuns(norm: string): string[] {
  return norm.match(/\d+/g) ?? [];
}

function isSubsequence(q: string, t: string): boolean {
  let i = 0;
  for (const ch of t) if (ch === q[i] && ++i === q.length) return true;
  return q.length === 0;
}

export const SCORE = { exact: 100, prefix: 80, token: 60, substring: 40, fuzzy: 20, none: 0 } as const;

function scoreText(text: string, qNorm: string): number {
  const tNorm = normalizeWardText(text);
  if (!tNorm) return 0;
  const qCore = wardCore(qNorm);
  const tCore = wardCore(tNorm);
  if (tNorm === qNorm || (qCore && tCore === qCore)) return SCORE.exact;
  if (tNorm.startsWith(qNorm) || (qCore && tCore.startsWith(qCore))) return SCORE.prefix;
  const qDigits = digitRuns(qNorm);
  if (qDigits.length > 0) {
    const tDigits = digitRuns(tNorm);
    const qLetters = qCore.replace(/\d+/g, "");
    if (qDigits.every((d) => tDigits.includes(d)) && (!qLetters || tNorm.includes(qLetters))) return SCORE.token;
  }
  if (tNorm.includes(qNorm) || (qCore && tCore.includes(qCore))) return SCORE.substring;
  if (qNorm.length >= 2 && isSubsequence(qNorm, tNorm)) return SCORE.fuzzy;
  return SCORE.none;
}

export function scoreWard(w: WardLike, query: string): number {
  const qNorm = normalizeWardText(query);
  if (!qNorm) return SCORE.substring;
  return Math.max(scoreText(w.name, qNorm), scoreText(w.code, qNorm));
}

/** Matching wards, best first; an empty query returns the wards in their given order. */
export function rankWards<T extends WardLike>(wards: T[], query: string, limit = 20): T[] {
  if (!normalizeWardText(query)) return wards.slice(0, limit);
  return wards
    .map((w, i) => ({ w, i, s: scoreWard(w, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.w);
}
