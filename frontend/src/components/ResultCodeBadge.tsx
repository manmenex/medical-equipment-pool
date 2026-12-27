import { resultCodeShortLabel } from "@/utils/syncReviewLabels";

/** Thai label for a sync result code, raw code in small grey text and as a
 * tooltip. Unknown codes fall back to showing the raw code. */
export function ResultCodeBadge({ code, plain = false }: { code: string; plain?: boolean }) {
  const label = resultCodeShortLabel(code);
  const known = label !== code;
  return (
    <span title={code} className="inline-flex flex-wrap items-baseline gap-1">
      <span
        className={plain ? "" : "rounded-full bg-status-repair/15 px-2 py-0.5 text-xs text-status-repair"}
        data-testid="result-code-label"
      >
        {label}
      </span>
      {known && (
        <span className="text-[10px] text-[var(--text-muted)]" data-testid="result-code-raw">
          {code}
        </span>
      )}
    </span>
  );
}
