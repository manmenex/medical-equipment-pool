import { useCallback, useEffect, useId, useState, type ReactNode } from "react";

const STORAGE_KEY = "settings.openSections";

function readOpen(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeOpen(id: string, open: boolean) {
  try {
    const next = new Set(readOpen());
    if (open) next.add(id);
    else next.delete(id);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
  } catch {
    /* storage unavailable: state just isn't remembered */
  }
}

function hashId(): string {
  try {
    return decodeURIComponent(window.location.hash.replace(/^#/, ""));
  } catch {
    return "";
  }
}

/**
 * Collapsible settings bar: a button showing only the title (and optional
 * one-line hint). Starts collapsed; open state is remembered per device, and
 * a matching `#id` URL hash opens and scrolls to it. Content stays mounted
 * (inert while collapsed) so unsaved edits survive a collapse.
 */
export function CollapsibleSection({
  id,
  title,
  hint,
  children,
  className = "",
}: {
  id: string;
  title: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  const uid = useId();
  const titleId = `${uid}-title`;
  const hintId = `${uid}-hint`;
  const panelId = `${uid}-panel`;
  const [open, setOpen] = useState(() => readOpen().includes(id) || hashId() === id);

  const toggle = useCallback(() => {
    setOpen((o) => !o);
  }, []);

  // `hidden` (display:none) is applied only after the close animation ends;
  // `expanded` flips a frame after un-hiding so the open animation runs.
  const [hidden, setHidden] = useState(!open);
  const [expanded, setExpanded] = useState(open);
  useEffect(() => {
    writeOpen(id, open);
    if (open) {
      setHidden(false);
      const raf = requestAnimationFrame(() => setExpanded(true));
      return () => cancelAnimationFrame(raf);
    }
    setExpanded(false);
    const t = setTimeout(() => setHidden(true), 200);
    return () => clearTimeout(t);
  }, [id, open]);

  useEffect(() => {
    const apply = () => {
      if (hashId() !== id) return;
      setOpen(true);
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView?.({ block: "start" }));
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, [id]);

  return (
    <section id={id} aria-labelledby={titleId} className={`surface rounded-xl border ${className}`}>
      <h2 className="m-0 text-sm font-medium">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          aria-labelledby={titleId}
          aria-describedby={hint ? hintId : undefined}
          onClick={toggle}
          className="flex min-h-11 w-full items-center gap-3 rounded-xl px-4 py-2 text-left"
        >
          <span className="min-w-0 flex-1">
            <span id={titleId} className="block">
              {title}
            </span>
            {hint && <span id={hintId} className="block text-xs font-normal text-[var(--text-muted)]">{hint}</span>}
          </span>
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            width="16"
            height="16"
            className={`shrink-0 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
          >
            <path d="M5 8l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </h2>
      <div
        id={panelId}
        role="region"
        aria-labelledby={titleId}
        hidden={hidden}
        className={`${hidden ? "" : "grid"} transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
          expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        }`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="flex flex-col gap-3 px-4 pb-4">{children}</div>
        </div>
      </div>
    </section>
  );
}
