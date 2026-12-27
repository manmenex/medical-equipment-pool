/** Shorten a full commit SHA for display; other values ("dev") pass through. */
export const shortSha = (v: string) => (/^[0-9a-f]{7,40}$/i.test(v) ? v.slice(0, 7) : v);
