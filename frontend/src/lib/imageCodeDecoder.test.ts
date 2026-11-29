import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readAll = vi.fn();
vi.mock("@/lib/barcodeCore", () => ({
  FALLBACK_SCALES: [1.0, 0.75, 1.5],
  readAll: (...a: unknown[]) => readAll(...a),
  closedImageData: (i: unknown) => i,
}));
vi.mock("@/lib/barcodeWasm", () => ({ ensureWasm: () => undefined }));

import { decodeImageFile } from "@/lib/imageCodeDecoder";

const closes: number[] = [];

function stubImage(w: number, h: number) {
  class FakeImage {
    naturalWidth = w;
    naturalHeight = h;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(v: string) {
      if (v) setTimeout(() => this.onload?.(), 0);
    }
  }
  vi.stubGlobal("Image", FakeImage);
}

beforeEach(() => {
  readAll.mockReset();
  readAll.mockResolvedValue([]);
  closes.length = 0;
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({ width: 1, height: 1 })),
  } as never);
});
afterEach(() => vi.unstubAllGlobals());

const bitmapStub = () =>
  vi.fn(async (_f: Blob, opts?: { resizeWidth: number; resizeHeight: number }) => ({
    width: opts?.resizeWidth ?? 0,
    close: () => closes.push(1),
  }));

describe("decodeImageFile", () => {
  it("decodes a huge photo from a bitmap resized to <= 2000px, never full size", async () => {
    stubImage(8000, 6000);
    const cib = bitmapStub();
    vi.stubGlobal("createImageBitmap", cib);
    readAll.mockResolvedValue(["CODE"]);
    expect(await decodeImageFile(new Blob(["x"]))).toEqual(["CODE"]);
    expect(cib).toHaveBeenCalledTimes(1);
    expect(cib.mock.calls[0][1]).toEqual({ resizeWidth: 2000, resizeHeight: 1500, resizeQuality: "high" });
    expect(closes).toHaveLength(1);
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });

  it("returns every code found in one photo (deduplicated)", async () => {
    stubImage(1000, 800);
    vi.stubGlobal("createImageBitmap", bitmapStub());
    readAll.mockResolvedValue(["A", "B", "A"]);
    expect(await decodeImageFile(new Blob(["x"]))).toEqual(["A", "B"]);
  });

  it("tries raw, then the closed copy at 1.0 / 0.75 / 1.5", async () => {
    stubImage(1000, 800);
    vi.stubGlobal("createImageBitmap", bitmapStub());
    readAll.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce(["DOT"]);
    expect(await decodeImageFile(new Blob(["x"]))).toEqual(["DOT"]);
    expect(readAll).toHaveBeenCalledTimes(3);
  });

  it("retries once at a capped 3000px, not natural size", async () => {
    stubImage(8000, 6000);
    const cib = bitmapStub();
    vi.stubGlobal("createImageBitmap", cib);
    // Pass 1: raw + 3 scales fail; the retry's raw read succeeds.
    for (let i = 0; i < 4; i++) readAll.mockResolvedValueOnce([]);
    readAll.mockResolvedValueOnce(["RETRY"]);
    expect(await decodeImageFile(new Blob(["x"]))).toEqual(["RETRY"]);
    expect(cib.mock.calls.map((c) => c[1]?.resizeWidth)).toEqual([2000, 3000]);
    expect(closes).toHaveLength(2);
  });

  it("returns nothing after both passes fail", async () => {
    stubImage(8000, 6000);
    vi.stubGlobal("createImageBitmap", bitmapStub());
    expect(await decodeImageFile(new Blob(["x"]))).toEqual([]);
    expect(readAll).toHaveBeenCalledTimes(8);
  });

  it("falls back to the <img> in a capped canvas when resize options are unsupported", async () => {
    stubImage(6000, 4000);
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new TypeError("opts")));
    readAll.mockResolvedValue(["IMG"]);
    expect(await decodeImageFile(new Blob(["x"]))).toEqual(["IMG"]);
  });
});
