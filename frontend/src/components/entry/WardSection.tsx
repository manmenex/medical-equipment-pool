import { useEffect, useId, useMemo, useRef, useState } from "react";

import { PlusEditorButton, QuickWardsEditor } from "@/components/QuickPresetEditors";
import { useQuickPresets } from "@/hooks/useQuickPresets";
import { useWardSuggestions, type WardSuggestionKind } from "@/hooks/useWardSuggestions";
import { rankWards, SCORE, scoreWard } from "@/lib/wardMatch";
import { LatestJobBar } from "@/components/entry/LatestJobBar";
import { ShiftChip } from "@/components/entry/ShiftChip";
import { useUiStore } from "@/store/uiStore";
import type { Ward } from "@/types";

interface WardSectionProps {
  title: string;
  contactLabel: string;
  wards: Ward[];
  wardId: string;
  onWardChange: (id: string) => void;
  contact: string;
  onContact: (v: string) => void;
  /** Receipt may accept equipment from any ward, so the ward is optional there. */
  required?: boolean;
  /** Owner request (2026-12-06): while the camera is open the filled card shrinks to one line. */
  collapsed?: boolean;
  /** Tapping the compact line asks the parent to expand the card again. */
  onExpand?: () => void;
  /** Owner 2026-12-14: smart ward chips for this kind of entry (Borrow = dispatch, Return = receipt). */
  suggestKind?: WardSuggestionKind;
}

const inputCls = "min-h-11 w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm";

// Roadmap PR27/PR28 (D3/D7): section 1 of the ward-first screens -- type-ahead
// ward search, chips of the most used wards (local history only), the optional
// ward contact name and phone (prefilled from the ward, editable).
export function WardSection({
  title,
  contactLabel,
  wards,
  wardId,
  onWardChange,
  contact,
  onContact,
  collapsed = false,
  onExpand,
  suggestKind,
}: WardSectionProps) {
  const wardUsage = useUiStore((s) => s.wardUsage);
  const lastWard = useUiStore((s) => s.lastWard);
  const selected = wards.find((w) => w.id === wardId);
  const [text, setText] = useState(selected?.name ?? "");
  const [open, setOpen] = useState(false);
  // Only set by arrow keys / mouse hover; null means nothing is highlighted.
  const [active, setActive] = useState<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const listId = `${uid}-ward-listbox`;
  const optId = (i: number) => `${uid}-ward-opt-${i}`;
  const { wardIds: pinnedIds } = useQuickPresets();
  const suggestions = useWardSuggestions(suggestKind);

  // Keep the text in step when the parent selects a ward (e.g. chips, restore).
  useEffect(() => {
    if (selected) setText(selected.name);
  }, [selected]);

  const matches = useMemo(
    () => rankWards(wards, selected && selected.name === text ? "" : text, 20),
    [text, wards, selected],
  );
  const showList = open && matches.length > 0;

  // Close on any press outside the input + list (mouse, pen and touch).
  useEffect(() => {
    if (!open) return;
    const onOutside = (e: Event) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const events = ["pointerdown", "mousedown", "touchstart"] as const;
    events.forEach((n) => document.addEventListener(n, onOutside));
    return () => events.forEach((n) => document.removeEventListener(n, onOutside));
  }, [open]);
  useEffect(() => setActive(null), [text]);

  // Enter picks only a highlighted item, or a single best exact/prefix match.
  const enterTarget = (): Ward | null => {
    if (active !== null && matches[active]) return matches[active];
    if (!text.trim() || (selected && selected.name === text)) return null;
    const top = matches[0];
    if (!top) return null;
    const s0 = scoreWard(top, text);
    if (s0 < SCORE.prefix) return null;
    if (matches.length > 1 && scoreWard(matches[1], text) >= s0) return null;
    return top;
  };

  // Smart suggestions come first; the user's configured quick wards follow (deduped).
  // Without a suggestion source (or while it is empty) the old usage chips remain.
  const starred = useMemo(
    () => new Set(suggestions.filter((s) => s.reason !== "neighbour").map((s) => s.ward_id)),
    [suggestions],
  );
  const chips = useMemo(() => {
    const list: Ward[] = [];
    const add = (w: Ward | undefined) => {
      if (w && !list.some((x) => x.id === w.id)) list.push(w);
    };
    for (const s of suggestions) add(wards.find((x) => x.id === s.ward_id));
    if (list.length === 0) {
      const byUse = wards
        .filter((w) => (wardUsage[w.id] ?? 0) > 0)
        .sort((a, b) => (wardUsage[b.id] ?? 0) - (wardUsage[a.id] ?? 0));
      byUse.slice(0, 4).forEach(add);
      if (list.length === 0 && lastWard) add(wards.find((x) => x.id === lastWard));
    }
    // Admin-configured quick wards follow, in the configured order.
    for (const id of pinnedIds) add(wards.find((x) => x.id === id));
    return list;
  }, [wards, wardUsage, lastWard, pinnedIds, suggestions]);

  const choose = (w: Ward) => {
    onWardChange(w.id);
    setText(w.name);
    setOpen(false);
  };

  // Collapse only once a ward is selected; without one the card stays open.
  if (collapsed && selected) {
    return (
      <section className="surface rounded-xl border px-3 py-1" aria-label={title}>
        <button
          type="button"
          onClick={onExpand}
          aria-label={`แก้ไข${title}`}
          className="flex min-h-11 w-full items-center gap-2 text-left text-xs"
        >
          <span data-testid="ward-compact" className="min-w-0 flex-1 truncate">
            {selected.name}
            {contact.trim() ? ` · ${contact.trim()}` : ""}
          </span>
          <span className="shrink-0 font-medium text-status-borrowed">[แก้ไข]</span>
        </button>
      </section>
    );
  }

  return (
    <section className="surface rounded-xl border p-3" aria-label={title}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <ShiftChip />
      </div>
      {suggestKind && (
        <LatestJobBar
          kind={suggestKind}
          wards={wards}
          wardId={wardId}
          contact={contact}
          onWardChange={onWardChange}
          onContact={onContact}
        />
      )}
      <div className="flex items-start gap-2">
        <div
          ref={wrapRef}
          className="relative min-w-0 flex-1"
          onBlur={(e) => {
            // Focus left both the input and the list (e.g. Tab away).
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
          }}
        >
          <input
            role="combobox"
            aria-label="ค้นหาหอผู้ป่วย"
            aria-expanded={showList}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showList && active !== null ? optId(active) : undefined}
            placeholder="พิมพ์ค้นหาหอผู้ป่วย"
            value={text}
            autoComplete="off"
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setText(e.target.value);
              setOpen(true);
              if (wardId) onWardChange("");
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setOpen(true);
                setActive((i) => (i === null ? 0 : Math.min(i + 1, matches.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => (i === null ? matches.length - 1 : Math.max(i - 1, 0)));
              } else if (e.key === "Enter" && showList) {
                e.preventDefault();
                const target = enterTarget();
                if (target) choose(target);
              } else if (e.key === "Escape") {
                setOpen(false);
              }
            }}
            className={inputCls}
          />
          {showList && (
            <ul id={listId} role="listbox" onMouseDown={(e) => e.preventDefault()} className="surface absolute z-10 mt-1 max-h-56 w-full overflow-auto rounded-lg border shadow-lg">
              {matches.map((w, i) => (
                <li key={w.id} id={optId(i)} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(w)}
                    className={`min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-status-borrowed/10 ${i === active ? "bg-status-borrowed/10" : ""}`}
                  >
                    {w.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <PlusEditorButton label="จัดการหอผู้ป่วยด่วน" title="หอผู้ป่วยด่วน">
          {(close) => <QuickWardsEditor onSaved={close} />}
        </PlusEditorButton>
      </div>
      {chips.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {chips.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => choose(w)}
              aria-pressed={w.id === wardId}
              className={`min-h-11 rounded-full border px-3 text-xs ${
                w.id === wardId ? "border-status-borrowed bg-status-borrowed/15 text-status-borrowed" : "border-[var(--border)]"
              }`}
            >
              {starred.has(w.id) && (
                <span aria-hidden="true" className="mr-1 opacity-70">
                  ★
                </span>
              )}
              {w.name}
            </button>
          ))}
        </div>
      )}
      <div className="mt-2 grid grid-cols-1 gap-2">
        <input
          aria-label={contactLabel}
          placeholder={contactLabel}
          value={contact}
          maxLength={100}
          onChange={(e) => onContact(e.target.value)}
          className={inputCls}
        />
      </div>
    </section>
  );
}
