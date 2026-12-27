import { useEffect, useRef, useState } from "react";

interface QRScannerProps {
  onScan: (text: string) => void;
  active: boolean;
}

// Rear camera at full HD: small / dotted hospital stickers do not decode from
// the default (often front / low-res) stream on phones.
const CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: { ideal: "environment" },
    width: { ideal: 1920 },
    height: { ideal: 1080 },
  },
};

const ATTEMPT_DELAY_MS = 200;

type TorchTrack = Omit<MediaStreamTrack, "getCapabilities"> & { getCapabilities?: () => { torch?: boolean } };

/** A code is accepted only when it was also decoded in the previous frame. */
export function acceptConfirmed(previous: Set<string>, codes: string[]): { emit: string[]; next: Set<string> } {
  const next = new Set(codes);
  return { emit: [...next].filter((c) => previous.has(c)), next };
}

export function QRScanner({ onScan, active }: QRScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<TorchTrack | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [torchOk, setTorchOk] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  // Keep the latest callback in a ref so a parent re-render (which passes a
  // new inline callback) does not tear down and restart the camera before a
  // frame ever gets decoded.
  const onScanRef = useRef(onScan);
  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    const video = videoRef.current;
    if (!active || !video) return;

    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let decoder: { decode(v: HTMLVideoElement): Promise<string[]>; dispose(): void } | null = null;

    // Owner 2026-12-14: a sticker reading BCM03206 was once accepted as BCM03203.
    // One frame is never trusted: a code is emitted only after two consecutive
    // decoded frames agree on it (see acceptConfirmed).
    let pending = new Set<string>();
    const loop = async () => {
      if (cancelled || !decoder) return;
      try {
        if (video.readyState >= 2) {
          const codes = await decoder.decode(video);
          const { emit, next } = acceptConfirmed(pending, codes);
          pending = next;
          if (!cancelled) for (const c of emit) onScanRef.current(c);
        }
      } catch {
        // a failed frame is just skipped
      }
      if (!cancelled) timer = setTimeout(loop, ATTEMPT_DELAY_MS);
    };

    (async () => {
      try {
        // Lazy: the wasm decoder is only fetched when a scan page opens the camera.
        const [{ createFrameDecoder }, media] = await Promise.all([
          import("@/lib/cameraFrameDecoder"),
          navigator.mediaDevices.getUserMedia(CONSTRAINTS),
        ]);
        if (cancelled) {
          media.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = media;
        decoder = createFrameDecoder();
        const track = media.getVideoTracks()[0] as unknown as TorchTrack | undefined;
        trackRef.current = track ?? null;
        setTorchOk(Boolean(track?.getCapabilities?.().torch));
        video.srcObject = media;
        await video.play().catch(() => undefined);
        void loop();
      } catch {
        if (!cancelled) setError("ไม่สามารถเข้าถึงกล้องได้ กรุณาอนุญาตการใช้งานกล้อง หรือค้นหาด้วยตนเอง");
      }
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      decoder?.dispose();
      stream?.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      trackRef.current = null;
      setTorchOk(false);
      setTorchOn(false);
    };
  }, [active]);

  async function toggleTorch() {
    const track = trackRef.current;
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      setTorchOk(false);
    }
  }

  if (!active) return null;

  return (
    <div className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-black">
      {error ? (
        <p className="p-4 text-sm text-status-repair">{error}</p>
      ) : (
        <>
          <video ref={videoRef} className="aspect-square w-full object-cover" muted playsInline />
          <div
            aria-hidden
            data-testid="scan-aim-frame"
            className="pointer-events-none absolute left-1/2 top-1/2 h-3/5 w-3/5 -translate-x-1/2 -translate-y-1/2 rounded-lg border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.25)]"
          />
          {torchOk && (
            <button
              type="button"
              onClick={toggleTorch}
              aria-pressed={torchOn}
              className="absolute bottom-2 right-2 rounded-full bg-black/60 px-3 py-1.5 text-xs text-white"
            >
              {torchOn ? "ปิดไฟฉาย" : "เปิดไฟฉาย"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
