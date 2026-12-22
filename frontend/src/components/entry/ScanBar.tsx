import { useCallback, useEffect, useRef, useState } from "react";

import { ImageScanButton } from "@/components/entry/ImageScanButton";
import { QRScanner } from "@/components/QRScanner";
import { searchCachedBcm } from "@/offline/localOps";
import { searchBcmSuggestions } from "@/services/equipment";
import type { BcmSuggestion } from "@/types";

export type ScanStatus = "idle" | "searching" | "found" | "problem";

/**
 * Optional rich handler result (Owner request 2026-12-06): names the scanned device so the status line can read
 * "✓ พบเครื่อง <code> · <detail>" or "✗ <code> <problem>". `problem` makes it a problem; `message` is the longer
 * reason handed back to callers that expect the legacy reason string (e.g. the image-scan review list).
 */
export interface ScanOutcome {
  /** Empty when no code is known (the generic status label is shown). */
  code: string;
  /** Found: the device status label. */
  detail?: string;
  /** Found: the device is not usable as-is (anything but available_at_pool), so the detail renders red. */
  detailBad?: boolean;
  /** Problem: short reason, e.g. "สแกนซ้ำ" / "ไม่พบ". */
  problem?: string;
  message?: string;
}

export function isScanOutcome(r: unknown): r is ScanOutcome {
  return typeof r === "object" && r !== null && typeof (r as ScanOutcome).code === "string";
}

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

export function ScanStatusIndicator({ status, text, detail, detailBad }: { status: ScanStatus; text?: string; detail?: string; detailBad?: boolean }) {
  if (status === "idle") return null;
  const v = STATUS_VIEW[status];
  return (
    <p aria-live="polite" data-testid="scan-status" data-status={status} className={`flex items-center gap-1.5 text-sm font-medium ${v.cls}`}>
      <span aria-hidden="true">{v.glyph}</span>
      {text ?? v.label}
      {detail && (
        <span data-testid="scan-status-detail" className={detailBad ? "text-red-600 dark:text-red-400" : undefined}>
          {" · "}
          {detail}
        </span>
      )}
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
  /** Told when the camera opens/closes (the dispatch screen folds its ward card while it is open). */
  onScanningChange?: (scanning: boolean) => void;
}

// Roadmap PR27/PR28: BCM text input + "สแกน QR" toggle (reuses the existing
// QRScanner). The scanner reports the same code on every frame, so repeats of
// one raw value inside a short window are dropped here.
export function ScanBar({ onBcm, onQr, busy, offline, showStatus = true, onScanningChange }: ScanBarProps) {
  const [text, setText] = useState("");
  const [status, setStatus] = useState<ScanStatus>("idle");
  const [statusText, setStatusText] = useState<string | undefined>(undefined);
  const [statusDetail, setStatusDetail] = useState<{ text: string; bad: boolean } | undefined>(undefined);
  const rootRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Runs a lookup handler and mirrors its outcome in the status line (latest lookup wins). */
  const track = useCallback((run: () => unknown, label?: string): unknown => {
    const id = ++seq.current;
    const settle = (s: ScanStatus, r?: unknown) => {
      if (!mounted.current || id !== seq.current) return;
      setStatus(s);
      if (isScanOutcome(r) && r.code) {
        setStatusText(s === "problem" ? `${r.code} ${r.problem ?? "มีปัญหา"}` : `พบเครื่อง ${r.code}`);
        setStatusDetail(s === "found" && r.detail ? { text: r.detail, bad: !!r.detailBad } : undefined);
      } else {
        setStatusText(undefined);
        setStatusDetail(undefined);
      }
    };
    // A rich outcome is mapped back to the legacy value (reason string / undefined) for callers.
    const legacy = (r: unknown) => (isScanOutcome(r) ? (r.problem !== undefined ? (r.message ?? `${r.code} ${r.problem}`) : undefined) : r);
    setStatus("searching");
    setStatusText(label ? `กำลังค้นหา ${label}...` : undefined);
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
          settle(isScanProblem(legacy(r)) ? "problem" : "found", r);
          return legacy(r);
        },
        (err: unknown) => {
          settle("problem");
          throw err;
        },
      );
    }
    settle(isScanProblem(legacy(out)) ? "problem" : "found", out);
    return legacy(out);
  }, []);
  const [scanning, setScanning] = useState(false);
  const last = useRef<{ raw: string; at: number } | null>(null);

  useEffect(() => {
    onScanningChange?.(scanning);
    // Bring the camera near the top of the screen when it opens (jsdom has no scrollIntoView).
    if (scanning) rootRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanning]);

  // Owner 2026-12-15: a typed partial code (e.g. part of a demo/loan serial) is never
  // auto-picked (exact-match rule, #385); instead the matching devices are listed and
  // the user taps the right one, which is then looked up by its exact code.
  const [picks, setPicks] = useState<BcmSuggestion[]>([]);
  const pick = (code: string) => {
    setPicks([]);
    void Promise.resolve(track(() => onBcm(code), code)).catch(() => undefined);
  };
  const submit = () => {
    const v = text.trim();
    // Never start (or show) a lookup for empty input.
    if (!v) return;
    setPicks([]);
    void Promise.resolve(track(() => onBcm(v), v))
      .then(async (res) => {
        // Only for "not found" (not duplicates or unusable devices).
        if (!isScanProblem(res) || !/ไม่พบ/.test(String(res ?? ""))) return;
        const list = offline ? await searchCachedBcm(v, 8) : await searchBcmSuggestions(v, 8);
        if (mounted.current) setPicks(list.filter((x) => x.bcm_code.trim().toLowerCase() !== v.toLowerCase()));
      })
      .catch(() => undefined);
    setText("");
  };

  const handleScan = useCallback(
    (raw: string): unknown => {
      if (!raw.trim()) return undefined;
      const now = Date.now();
      if (last.current && last.current.raw === raw && now - last.current.at < 3000) return undefined;
      last.current = { raw, at: now };
      return track(() => onQr(raw));
    },
    [onQr, track],
  );

  return (
    <div ref={rootRef} className="flex flex-col gap-2">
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
      {picks.length > 0 && (
        <div role="group" aria-label="เลือกเครื่องที่ตรงกับที่พิมพ์" className="flex flex-col gap-1">
          <p className="text-xs text-[var(--text-muted)]">ไม่พบรหัสตรงตัว แตะเลือกเครื่อง:</p>
          <div className="flex flex-wrap gap-2">
            {picks.map((x) => (
              <button
                key={x.id}
                type="button"
                onClick={() => pick(x.bcm_code)}
                className="min-h-11 rounded-lg border border-[var(--border)] px-3 text-sm font-medium"
              >
                {x.bcm_code}
              </button>
            ))}
          </div>
        </div>
      )}
      {showStatus && <ScanStatusIndicator status={status} text={statusText} detail={statusDetail?.text} detailBad={statusDetail?.bad} />}
      {/* Hidden offline with the camera: the lazy zxing chunk may not be cached, and QR lookup needs the server (D1). */}
      {!offline && <ImageScanButton onScan={handleScan} />}
      {!offline && scanning && <QRScanner active onScan={handleScan} />}
    </div>
  );
}
