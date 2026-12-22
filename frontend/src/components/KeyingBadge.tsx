import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { getKeyingStatus, type KeyingBadgeData, type KeyingMap } from "@/services/keyingStatus";

const MAX_IDS = 200;

/** D34: one lookup for the transactions on screen. A failure just hides the
 *  badges (informational only; never blocks the page). */
export function useKeyingStatus(transactionIds: string[]): KeyingMap | undefined {
  const ids = Array.from(new Set(transactionIds)).sort().slice(0, MAX_IDS);
  const q = useQuery({
    queryKey: ["keying-status", ids],
    queryFn: () => getKeyingStatus(ids),
    enabled: ids.length > 0,
    retry: false,
    staleTime: 15_000,
    placeholderData: keepPreviousData, // badges stay while the id set changes
  });
  return q.data;
}

/** Read-only badge. Renders nothing when there is no export event
 *  (demo/loan, legacy rows) so those rows stay unchanged. */
export function KeyingBadge({ badge, label }: { badge: KeyingBadgeData | null | undefined; label?: string }) {
  if (!badge) return null;
  let text: string;
  let tone = "bg-black/10 text-[var(--text-muted)]";
  switch (badge.status) {
    case "keyed":
      text = `คีย์ N Smart แล้ว${badge.nsmart_ref ? ` (${badge.nsmart_ref})` : ""}`;
      tone = "bg-emerald-500/15 text-emerald-500";
      break;
    case "pending":
      text = "รอคีย์";
      break;
    case "cancelled":
      text = "ถูกยกเลิก – ตรวจ N Smart";
      tone = "bg-amber-500/15 text-amber-500";
      break;
    case "skipped":
      text = `ข้ามการคีย์${badge.message ? `: ${badge.message}` : ""}`;
      break;
    default:
      text = `ต้องคีย์เอง${badge.message ? `: ${badge.message}` : ""}`;
      tone = "bg-amber-500/15 text-amber-500";
  }
  const warn = badge.superseded_keyed && badge.status !== "cancelled";
  return (
    <>
    <span
      data-testid="keying-badge"
      data-status={badge.status}
      className={`ml-2 inline-block rounded-full px-2 py-0.5 text-[11px] ${tone}`}
    >
      {label ? `${label}: ` : ""}
      {text}
    </span>
    {warn && (
      <span data-testid="keying-badge-superseded" className="ml-2 inline-block rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-500">
        {label ? `${label}: ` : ""}ถูกยกเลิก – ตรวจ N Smart
      </span>
    )}
    </>
  );
}
