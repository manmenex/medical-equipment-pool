import { prepareZXingModule, readBarcodes, type ReaderOptions } from "zxing-wasm/reader";

// Shared zxing-wasm decoding core (camera + photo). Everything runs on the
// device; frames and images are never uploaded, stored or logged.

export const READER_OPTIONS: ReaderOptions = {
  formats: ["QRCode", "Code128", "Code39", "EAN-13"],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
};

/** Fallback scales for the preprocessed pass(es). */
export const FALLBACK_SCALES = [1.0, 0.75, 1.5] as const;

/** Points the wasm loader at a self-hosted .wasm (url) or raw bytes (tests). */
export function configureWasm(source: { url: string } | { binary: ArrayBuffer }): void {
  prepareZXingModule({
    overrides:
      "url" in source
        ? { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? source.url : prefix + path) }
        : { wasmBinary: source.binary },
    fireImmediately: false,
  });
}

interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Separable 3x3 max (max = true) or min filter on a w*h gray plane. */
function filter3(src: Uint8ClampedArray, w: number, h: number, max: boolean): Uint8ClampedArray {
  const tmp = new Uint8ClampedArray(src.length);
  const out = new Uint8ClampedArray(src.length);
  const pick = max ? Math.max : Math.min;
  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) {
      let v = src[r + x];
      if (x > 0) v = pick(v, src[r + x - 1]);
      if (x < w - 1) v = pick(v, src[r + x + 1]);
      tmp[r + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = tmp[y * w + x];
      if (y > 0) v = pick(v, tmp[(y - 1) * w + x]);
      if (y < h - 1) v = pick(v, tmp[(y + 1) * w + x]);
      out[y * w + x] = v;
    }
  }
  return out;
}

/**
 * Grayscale + 3x3 morphological close (max filter then min filter, i.e. cv2.MORPH_CLOSE). Fills the
 * light gaps between the dark dots of dotted QR stickers. Returns a gray plane.
 */
export function grayClose3x3(img: Pixels): Uint8ClampedArray {
  const { data, width: w, height: h } = img;
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (data[p] * 299 + data[p + 1] * 587 + data[p + 2] * 114) / 1000;
  }
  return filter3(filter3(gray, w, h, true), w, h, false);
}

/** Preprocessed copy as ImageData-shaped RGBA pixels (gray replicated). */
export function closedImageData(img: Pixels): ImageData {
  const gray = grayClose3x3(img);
  const out = new Uint8ClampedArray(gray.length * 4);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    out[p] = out[p + 1] = out[p + 2] = gray[i];
    out[p + 3] = 255;
  }
  return { data: out, width: img.width, height: img.height, colorSpace: "srgb" } as ImageData;
}

export async function readAll(img: ImageData): Promise<string[]> {
  try {
    const res = await readBarcodes(img, READER_OPTIONS);
    return res.filter((r) => r.isValid && r.text).map((r) => r.text);
  } catch {
    return [];
  }
}
