// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { PNG } from "pngjs";
import { beforeAll, describe, expect, it } from "vitest";

import { closedImageData, configureWasm, grayClose3x3, readAll } from "@/lib/barcodeCore";

const require = createRequire(import.meta.url);

function rgba(w: number, h: number, gray: number[]) {
  const data = new Uint8ClampedArray(w * h * 4);
  gray.forEach((g, i) => {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = g;
    data[i * 4 + 3] = 255;
  });
  return { data, width: w, height: h };
}

describe("grayClose3x3", () => {
  it("is a max-then-min close: a 1px dark line is filled, a wide dark band survives", () => {
    // 7x3 rows: light, 1px dark line at x=1, light, 3px dark band at x=4..6 (touching edge).
    const row = [255, 0, 255, 255, 0, 0, 0];
    const out = grayClose3x3(rgba(7, 3, [...row, ...row, ...row]));
    expect(Array.from(out.slice(7, 14))).toEqual([255, 255, 255, 255, 0, 0, 0]);
  });

  it("leaves a uniformly light image light", () => {
    const out = grayClose3x3(rgba(4, 4, new Array(16).fill(200)));
    expect(new Set(out)).toEqual(new Set([200]));
  });

  it("returns opaque RGBA with gray replicated", () => {
    const img = closedImageData(rgba(2, 2, [10, 10, 10, 10]));
    expect(Array.from(img.data.slice(0, 4))).toEqual([10, 10, 10, 255]);
  });
});

function scaleBilinear(src: ImageData, s: number): ImageData {
  const w = Math.round(src.width * s);
  const h = Math.round(src.height * s);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(src.height - 1, Math.max(0, (y + 0.5) / s - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(src.height - 1, y0 + 1);
    for (let x = 0; x < w; x++) {
      const fx = Math.min(src.width - 1, Math.max(0, (x + 0.5) / s - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(src.width - 1, x0 + 1);
      for (let c = 0; c < 4; c++) {
        const at = (xx: number, yy: number) => src.data[(yy * src.width + xx) * 4 + c];
        const top = at(x0, y0) * (1 - (fx - x0)) + at(x1, y0) * (fx - x0);
        const bot = at(x0, y1) * (1 - (fx - x0)) + at(x1, y1) * (fx - x0);
        out[(y * w + x) * 4 + c] = top * (1 - (fy - y0)) + bot * (fy - y0);
      }
    }
  }
  return { data: out, width: w, height: h } as ImageData;
}

describe("dotted QR fixture (zxing-wasm in node)", () => {
  let img: ImageData;
  beforeAll(() => {
    const wasm = readFileSync(require.resolve("zxing-wasm/reader/zxing_reader.wasm"));
    configureWasm({ binary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer });
    const png = PNG.sync.read(readFileSync(new URL("../test/fixtures/dotted-qr.png", import.meta.url)));
    img = { data: new Uint8ClampedArray(png.data), width: png.width, height: png.height } as ImageData;
  });

  it("fails raw, succeeds after the grayscale close", async () => {
    expect(await readAll(img)).toEqual([]);
    // The production fallback retries the closed copy at 1.0 / 0.75 / 1.5.
    let found: string[] = [];
    for (const s of [1.0, 0.75, 1.5]) {
      found = await readAll(closedImageData(s === 1 ? img : scaleBilinear(img, s)));
      if (found.length) break;
    }
    expect(found.length).toBeGreaterThanOrEqual(1);
    // Synthetic dotted QR (dummy example.invalid payload): assert shape only.
    expect(found[0].startsWith("http")).toBe(true);
    expect(found[0].length).toBeGreaterThan(20);
  }, 60_000);
});
