import type { ReactNode } from "react";

import { SourceBadge } from "@/components/SourceBadge";
import type { EquipmentSource } from "@/types";

interface Props {
  bcm: string;
  name: string;
  source?: EquipmentSource | null;
  warn?: boolean;
  /** Status text/glyphs shown between the name and the "›". */
  summary?: ReactNode;
  /** Present: the row is a button (Borrow/Return item). Absent: a static row that may hold its own buttons. */
  onClick?: (row: HTMLElement) => void;
  /** The row's panel is open below it (Borrow/Return): tap again to fold. */
  open?: boolean;
  ariaLabel?: string;
}

/** The scanned-device row shared by the Borrow and Return pages. */
export function DeviceRow({ bcm, name, source, warn, summary, onClick, open, ariaLabel }: Props) {
  const cls = `flex min-h-11 w-full items-center gap-2 rounded-lg border px-3 py-2 text-left ${
    warn ? "border-amber-500/60 bg-amber-500/10" : "border-[var(--border)]"
  }`;
  const body = (
    <>
      <strong className="text-sm">{bcm}</strong>
      <SourceBadge source={source} />
      <span className="min-w-0 flex-1 truncate text-xs text-[var(--text-muted)]">{name}</span>
      {summary}
      <span aria-hidden="true" className={open ? "rotate-90" : undefined}>
        ›
      </span>
    </>
  );
  return onClick ? (
    <button type="button" aria-label={ariaLabel} aria-expanded={open} onClick={(e) => onClick(e.currentTarget)} className={cls}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}
