/** Subtle inline "updating" note shown while data already on screen is refetched. */
export function UpdatingHint({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <span role="status" className="text-xs text-[var(--text-muted)]">
      กำลังอัปเดต…
    </span>
  );
}
