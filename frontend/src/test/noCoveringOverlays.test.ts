// Owner rule (2026-12-02): nothing may float over a button. A `fixed` element is
// allowed only as a full-screen modal backdrop (`fixed inset-0`, which blocks the
// page on purpose until it is closed) or as the phone bottom menu (the main area
// reserves room for it with pb-20). Toasts, banners and floating bars must sit
// in the page flow. See docs/UI_RULES.md.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
const ALLOWED_FILES = new Set(["layouts/AppShell.tsx"]); // bottom nav

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [p] : [];
  });
}

describe("UI rule: no overlay covers a button", () => {
  it("uses `fixed` only for full-screen modal backdrops (and the bottom menu)", () => {
    const offenders: string[] = [];
    for (const file of files(SRC)) {
      const rel = relative(SRC, file).replace(/\\/g, "/");
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          for (const m of line.matchAll(/["'`]([^"'`]*\bfixed\b[^"'`]*)["'`]/g)) {
            const cls = m[1];
            if (/\binset-0\b/.test(cls) || ALLOWED_FILES.has(rel)) continue;
            offenders.push(`${rel}:${i + 1}: ${cls}`);
          }
        });
    }
    expect(offenders).toEqual([]);
  });

  it("keeps every modal backdrop above the bottom nav's z-index", () => {
    const navZ = Number(/bottom-0 z-(\d+)/.exec(readFileSync(join(SRC, "layouts/AppShell.tsx"), "utf8"))?.[1]);
    expect(navZ).toBeGreaterThan(0); // the nav declares an explicit z-index
    const offenders: string[] = [];
    for (const file of files(SRC)) {
      const rel = relative(SRC, file).replace(/\\/g, "/");
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        for (const m of line.matchAll(/["'`]([^"'`]*\bfixed inset-0\b[^"'`]*)["'`]/g)) {
          const z = /\bz-(?:\[(\d+)\]|(\d+))/.exec(m[1]);
          if (!z || Number(z[1] ?? z[2]) <= navZ) offenders.push(`${rel}:${i + 1}: ${m[1]}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("writes the `fixed inset-0` backdrop only inside ModalBackdrop", () => {
    // Hand-rolled backdrops skip the body portal, the z-[60] layer and the ref-counted scroll lock.
    const offenders: string[] = [];
    for (const file of files(SRC)) {
      const rel = relative(SRC, file).replace(/\\/g, "/");
      if (rel === "components/ModalBackdrop.tsx") continue;
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (/\bfixed\b[^"'`]*\binset-0\b|\binset-0\b[^"'`]*\bfixed\b/.test(line)) offenders.push(`${rel}:${i + 1}: use <ModalBackdrop>`);
        });
    }
    expect(offenders).toEqual([]);
  });
});
