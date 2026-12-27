/** "สแกนเครื่อง (N เครื่อง)" heading with N as a bold green pill (Owner request 2026-12-06). */
export function ScanCountHeading({ count }: { count: number }) {
  return (
    <h2 className="mb-2 text-sm font-semibold" aria-label={`สแกนเครื่อง (${count} เครื่อง)`}>
      สแกนเครื่อง (
      <span data-testid="scan-count" className="rounded-full bg-green-600/15 px-2 py-0.5 font-bold text-green-700 dark:text-green-400">
        {count}
      </span>{" "}
      เครื่อง)
    </h2>
  );
}
