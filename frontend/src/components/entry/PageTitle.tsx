/**
 * Page colour identity (Owner 2026-12-14): Borrow = blue, Return = green, so staff see at a glance which page they
 * are on. The classes are static strings so Tailwind keeps them; `data-accent` / test ids let tests assert them.
 */
export type EntryAccent = "borrow" | "return";

export const ENTRY_ACCENT: Record<EntryAccent, { title: string; border: string; button: string; tab: string }> = {
  borrow: {
    title: "text-blue-700 dark:text-blue-300",
    border: "!border-blue-600/70 dark:!border-blue-400/70",
    button: "bg-blue-700 dark:bg-blue-600",
    tab: "bg-blue-600/15 text-blue-700 dark:text-blue-300",
  },
  return: {
    title: "text-green-700 dark:text-green-300",
    border: "!border-green-600/70 dark:!border-green-400/70",
    button: "bg-green-700 dark:bg-green-600",
    tab: "bg-green-600/15 text-green-700 dark:text-green-300",
  },
};

// Outbound arrow (dispatch) / inbound arrow (receive), decorative -- the Thai title carries the meaning.
const ICON_PATH: Record<EntryAccent, string> = {
  borrow: "M5 12h14M13 6l6 6-6 6",
  return: "M19 12H5M11 6l-6 6 6 6",
};

export function PageTitle({ accent, children }: { accent: EntryAccent; children: string }) {
  return (
    <h1 data-testid="page-title" data-accent={accent} className={`flex items-center gap-2 text-lg font-semibold ${ENTRY_ACCENT[accent].title}`}>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d={ICON_PATH[accent]} />
      </svg>
      {children}
    </h1>
  );
}
