import { Link } from "react-router-dom";

interface StatCardProps {
  label: string;
  value: number;
  to?: string;
  accentClassName?: string;
}

export function StatCard({ label, value, to, accentClassName = "text-status-available" }: StatCardProps) {
  const content = (
    <div className="surface flex flex-col gap-1 rounded-xl border p-4 transition hover:border-status-borrowed hover:shadow-md">
      <span className="truncate whitespace-nowrap text-sm text-[var(--text-muted)]" title={label}>
        {label}
      </span>
      <span className={`text-2xl font-semibold ${accentClassName}`}>{value.toLocaleString()}</span>
    </div>
  );
  return to ? (
    <Link
      to={to}
      className="block cursor-pointer rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-status-borrowed"
    >
      {content}
    </Link>
  ) : (
    content
  );
}
