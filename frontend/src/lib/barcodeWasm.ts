import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";

import { configureWasm } from "@/lib/barcodeCore";

// Self-hosted wasm (emitted by Vite, precached by the PWA): no CDN, works offline.
let done = false;
export function ensureWasm(): void {
  if (done) return;
  done = true;
  configureWasm({ url: wasmUrl });
}
