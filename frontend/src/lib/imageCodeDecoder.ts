import { closedImageData, FALLBACK_SCALES, readAll } from "@/lib/barcodeCore";
import { ensureWasm } from "@/lib/barcodeWasm";

// Decodes every code in a photo entirely in the browser (zxing-wasm). Nothing
// is uploaded, stored or logged. One photo may yield several codes.
//
// Memory: a 48 MP photo is never decoded at full size. Each pass asks the
// browser for a bitmap already resized to a capped long side
// (createImageBitmap resize options), or, where those are unsupported, draws
// the <img> straight into a capped canvas. Pass 1 caps at FAST_SIDE; the
// retry caps at RETRY_SIDE. Within a pass: raw first, then (nothing found) the
// grayscale 3x3-closed copy at scales 1.0 / 0.75 / 1.5 for dotted stickers.
// Everything is released after each image.
export const FAST_SIDE = 2000;
export const RETRY_SIDE = 3000;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image load failed"));
    img.src = url;
  });
}

async function resizedSource(
  img: HTMLImageElement,
  file: Blob,
  w: number,
  h: number,
): Promise<{ source: CanvasImageSource; close: () => void }> {
  const resized = w !== img.naturalWidth || h !== img.naturalHeight;
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = resized
        ? await createImageBitmap(file, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" })
        : await createImageBitmap(file);
      return { source: bmp, close: () => bmp.close() };
    } catch {
      // resize options unsupported: fall through to the <img> path.
    }
  }
  return { source: img, close: () => undefined };
}

function pixels(source: CanvasImageSource, w: number, h: number): ImageData | null {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function decodePass(img: HTMLImageElement, file: Blob, cap: number): Promise<string[]> {
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  const base = Math.min(1, cap / Math.max(nw, nh));
  const w = Math.max(1, Math.round(nw * base));
  const h = Math.max(1, Math.round(nh * base));
  const { source, close } = await resizedSource(img, file, w, h);
  try {
    const raw = pixels(source, w, h);
    if (!raw) return [];
    const found = await readAll(raw);
    if (found.length) return found;
    for (const s of FALLBACK_SCALES) {
      // Scaled copies are drawn from the already-capped source, never the original.
      const frame = s === 1 ? raw : pixels(source, Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)));
      if (!frame) continue;
      const res = await readAll(closedImageData(frame));
      if (res.length) return res;
    }
    return [];
  } catch {
    return [];
  } finally {
    close();
  }
}

/** Returns the decoded codes of one image (empty when nothing readable). */
export async function decodeImageFile(file: Blob): Promise<string[]> {
  ensureWasm();
  const url = URL.createObjectURL(file);
  let img: HTMLImageElement | null = null;
  try {
    img = await loadImage(url);
    const long = Math.max(img.naturalWidth, img.naturalHeight);
    const caps = long > FAST_SIDE ? [FAST_SIDE, RETRY_SIDE] : [FAST_SIDE];
    for (const cap of caps) {
      const found = await decodePass(img, file, cap);
      if (found.length) return [...new Set(found)];
    }
    return [];
  } catch {
    return [];
  } finally {
    if (img) img.src = "";
    URL.revokeObjectURL(url);
  }
}
