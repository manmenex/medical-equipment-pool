import { useBackNavigation } from "@/hooks/useBackNavigation";

/** Small "‹ กลับ" link above a sub-page title; renders nothing on bottom-nav top-level pages. */
export function BackLink() {
  const { isSubPage, goBack } = useBackNavigation();
  if (!isSubPage) return null;
  return (
    <button
      type="button"
      onClick={goBack}
      className="mb-1 inline-flex min-h-[28px] items-center self-start text-sm text-[var(--text-muted)] hover:underline"
    >
      ‹ กลับ
    </button>
  );
}
