import { closedImageData, FALLBACK_SCALES, readAll } from "@/lib/barcodeCore";
import { ensureWasm } from "@/lib/barcodeWasm";

// Camera frames: centre crop (~60%), a raw pass then at most one preprocessed
// pass per frame (max 2 passes); the fallback scale rotates frame by frame.
export const CROP_FRACTION = 0.6;

export interface FrameDecoder {
  decode(video: HTMLVideoElement): Promise<string[]>;
  dispose(): void;
}

export function createFrameDecoder(): FrameDecoder {
  ensureWasm();
  let canvas: HTMLCanvasElement | null = document.createElement("canvas");
  let attempt = 0;

  function grab(video: HTMLVideoElement, scale: number): ImageData | null {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!canvas || !vw || !vh) return null;
    const sw = Math.round(vw * CROP_FRACTION);
    const sh = Math.round(vh * CROP_FRACTION);
    canvas.width = Math.max(1, Math.round(sw * scale));
    canvas.height = Math.max(1, Math.round(sh * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(video, Math.round((vw - sw) / 2), Math.round((vh - sh) / 2), sw, sh, 0, 0, canvas.width, canvas.height);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  }

  return {
    async decode(video) {
      const raw = grab(video, 1);
      if (!raw) return [];
      const found = await readAll(raw);
      if (found.length) return found;
      const scale = FALLBACK_SCALES[attempt++ % FALLBACK_SCALES.length];
      const frame = scale === 1 ? raw : grab(video, scale);
      return frame ? readAll(closedImageData(frame)) : [];
    },
    dispose() {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      canvas = null;
    },
  };
}
