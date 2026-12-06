import { useCallback, useEffect, useRef, useState } from "react";

import { ImageScanButton } from "@/components/entry/ImageScanButton";
import { QRScanner } from "@/components/QRScanner";

export type ScanStatus = "idle" | "searching" | "found" | "problem";

// Owner request (2026-12-06): a status light on the scan input. Colour is never
// the only cue -- each state has its own glyph and Thai label.
const STATUS_VIEW: Record<Exclude<ScanStatus, "idle">, { label: string; glyph: string; cls: string }> = {
  searching: { label: "กำลังค้นหา...", glyph: "●", cls: "text-orange-600 dark:text-orange-400" },
  found: { label: "พบเครื่อง", glyph: "✓", cls: "text-green-700 dark:text-green-400" },
  problem: { label: "ไม่พบ / มีปัญหา", glyph: "✗", cls: "text-red-600 dark:text-red-400" },
};

/** A handler result counts as a problem when it is a reason string (or `false`); anything else is "found". */
export function isScanProblem(result: unknown): boolean {
  return typeof result === "string" || result === false;
}

export function ScanStatusIndicator({ status }: { status: ScanStatus }) {
  if (status === "idle") return null;
  const v = STATUS_VIEW[status];
  return (
    <p aria-live="polite" data-testid="scan-status" data-status={status} className={`flex items-center gap-1.5 text-sm font-medium ${v.cls}`}>
      <span aria-hidden="true">{v.glyph}</span>
      {v.label}
    </p>
  );
}

interface ScanBarProps {
  /** May return a reason string (or false) for a problem, a Promise of it, or nothing (found). */
  onBcm: (text: string) => unknown;
  /** May resolve to a reason string when the scan raised a blocking prompt/notice (duplicate, switch flow...). */
  onQr: (raw: string) => unknown;
  busy?: boolean;
  /** QR scanning needs the camera + server (decision D1): hidden while offline. */
  offline?: boolean;
  /** Show the green / orange / red status line (default on). */
  showStatus?: boolean;
}

// Roadmap PR27/PR28: BCM text input + "สแกน QR" toggle (reuses the existing
// QRScanner). The scanner reports the same code on every frame, so repeats of
// one raw value inside a short window are dropped here.
export function ScanBar({ onBcm, onQr, busy, offline, showStatus = true }: ScanBarProps) {
  const [text, setText] = useState("");
  const [status, setStatus] = useState<ScanStatus>("idle");
  const seq = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Runs a lookup handler and mirrors its outcome in the status line (latest lookup wins). */
  const track = useCallback((run: () => unknown): unknown => {
    const id = ++seq.current;
    const settle = (s: ScanStatus) => {
      if (mounted.current && id === seq.current) setStatus(s);
    };
    setStatus("searching");
    let out: unknown;
    try {
      out = run();
    } catch (err) {
      settle("problem");
      throw err;
    }
    if (out && typeof (out as Promise<unknown>).then === "function") {
      return (out as Promise<unknown>).then(
        (r) => {
          settle(isScanProblem(r) ? "problem" : "found");
          return r;
        },
        (err: unknown) => {
          settle("problem");
          throw err;
        },
      );
    }
    settle(isScanProblem(out) ? "problem" : "found");
    return out;
  }, []);
  const [scanning, setScanning] = useState(false);
  const last = useRef<{ raw: string; at: number } | null>(null);

  const submit = () => {
    const v = text.trim();
    if (!v) return;
    void Promise.resolve(track(() => onBcm(v))).catch(() => undefined);
    setText("");
  };

  const handleScan = useCallback(
    (raw: string): unknown => {
      const now = Date.now();
      if (last.current && last.current.raw === raw && now - last.current.at < 3000) return undefined;
      last.current = { raw, at: now };
      return track(() => onQr(raw));
    },
    [onQr, track],
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <input
          aria-label="รหัส BCM"
          placeholder="กรอกรหัส BCM แล้วกด Enter"
          value={text}
          autoComplete="off"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm"
        />
        <button
          type="button"
          onClick={submit}
          disabled={busy || !text.trim()}
          className="min-h-11 shrink-0 rounded-lg border border-[var(--border)] px-3 text-sm disabled:opacity-50"
        >
          เพิ่ม
        </button>
        {!offline && (
          <button
            type="button"
            aria-pressed={scanning}
            onClick={() => setScanning((s) => !s)}
            className="min-h-11 shrink-0 whitespace-nowrap rounded-lg bg-status-borrowed px-3 text-sm font-medium text-white"
          >
            {scanning ? "ปิดกล้อง" : "สแกน QR"}
          </button>
        )}
      </div>
      {showStatus && <ScanStatusIndicator status={status} />}
      {/* Hidden offline with the camera: the lazy zxing chunk may not be cached, and QR lookup needs the server (D1). */}
      {!offline && <ImageScanButton onScan={handleScan} />}
      {!offline && scanning && <QRScanner active onScan={handleScan} />}
    </div>
  );
}
