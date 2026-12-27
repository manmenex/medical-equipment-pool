import { useLatestJob } from "@/hooks/useLatestJob";
import type { LatestJobKind } from "@/lib/latestJobLocal";
import type { Ward } from "@/types";

interface Props {
  kind: LatestJobKind;
  wards: Ward[];
  wardId: string;
  contact: string;
  onWardChange: (id: string) => void;
  onContact: (v: string) => void;
}

/**
 * Owner 2026-12-21: one-tap "งานล่าสุด" bar -- refills ward + contact name only (never HN or devices).
 * Owner 2026-12-22: it shows the OTHER side's latest job, since one ward visit usually has both
 * a dispatch and a receipt. `kind` is the page's own side.
 */
export function LatestJobBar({ kind, wards, wardId, contact, onWardChange, onContact }: Props) {
  const job = useLatestJob(kind === "dispatch" ? "receipt" : "dispatch");
  if (!job || (wardId && contact.trim())) return null;
  if (!wards.some((w) => w.id === job.ward_id)) return null;
  const d = new Date(job.at);
  const hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const name = job.contact_name?.trim();
  return (
    <button
      type="button"
      data-testid="latest-job-bar"
      onClick={() => {
        onWardChange(job.ward_id);
        onContact(name ?? "");
      }}
      className="mb-2 flex min-h-11 w-full items-center gap-1 rounded-lg border border-[var(--border)] px-3 text-left text-xs"
    >
      <span aria-hidden="true">↩</span>
      <span className="min-w-0 flex-1 truncate">
        งานล่าสุด: {job.ward_name}
        {name ? ` · ${name}` : ""} · {hhmm}
      </span>
    </button>
  );
}
