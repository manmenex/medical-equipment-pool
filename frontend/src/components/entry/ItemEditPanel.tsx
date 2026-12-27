import type { ReactNode } from "react";

import { checkResults, checksLabel } from "@/services/checks";
import type { Checks } from "@/types";

/** ✓✓✓ (green) / ✗ (orange) per check; compact summary for a row. */
export function CheckGlyphs({ checks }: { checks: Checks | null }) {
  if (!checks) return null;
  return (
    <span
      role="img"
      aria-label={checksLabel(checks)}
      title={checksLabel(checks)}
      className="whitespace-nowrap text-xs tracking-tight"
    >
      {checkResults(checks).map((ok, i) => (
        <span key={i} className={ok ? "text-status-available" : "font-bold text-orange-400"}>
          {ok ? "✓" : "✗"}
        </span>
      ))}
    </span>
  );
}

interface ItemEditPanelProps {
  bcm: string;
  statusLine?: ReactNode;
  onRemove: () => void;
  onDone: () => void;
  children: ReactNode;
  /**
   * Roadmap PR29 slot: the optional patient HN field (components/entry/HnField)
   * goes here on the dispatch screen only; the receipt screen leaves it empty.
   */
  extraSlot?: ReactNode;
  /** This device is being saved: a change now would not be part of the save. */
  locked?: boolean;
}

// Inline panel under its DeviceRow, shared by the dispatch and receipt screens. The row
// above stays put and folds it, so the panel does not repeat the code and name.
export function ItemEditPanel({ bcm, statusLine, onRemove, onDone, children, extraSlot, locked = false }: ItemEditPanelProps) {
  return (
    <fieldset disabled={locked} aria-label={`แก้ไข ${bcm}`} className="surface flex min-w-0 flex-col gap-2 rounded-lg border-2 border-status-borrowed p-2">
      {statusLine && <div className="text-xs">{statusLine}</div>}
      {locked && <p role="status" className="text-xs text-amber-400">กำลังบันทึกเครื่องนี้ แก้ไขได้เมื่อบันทึกเสร็จ</p>}
      {children}
      {extraSlot}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onRemove}
          className="min-h-11 shrink-0 whitespace-nowrap rounded-md border border-status-repair px-3 text-[13px] text-status-repair"
        >
          ลบออก
        </button>
        <button type="button" onClick={onDone} className="min-h-11 flex-1 rounded-lg bg-status-borrowed py-2 text-sm font-medium text-white">
          เสร็จ
        </button>
      </div>
    </fieldset>
  );
}
