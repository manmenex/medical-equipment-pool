import { useQuery } from "@tanstack/react-query";

import { fetchServerVersion } from "@/services/system";

const shortSha = (v: string) => (/^[0-9a-f]{7,40}$/i.test(v) ? v.slice(0, 7) : v);

/** Thai Buddhist-era date/time in Asia/Bangkok, e.g. "2 ธ.ค. 2569 10:04". */
export function formatBuildTime(iso: string): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function Row({ label, version, time }: { label: string; version: string; time: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
      <span className="text-[var(--text-muted)]">{label}</span>
      <span>
        <span className="font-mono">{version ? shortSha(version) : "-"}</span> · {formatBuildTime(time)}
      </span>
    </div>
  );
}

// Read-only, always visible (not collapsible) so staff can check at a glance
// on a phone whether the app is up to date. Sits in the page flow.
export function VersionCard({
  appVersion = __APP_VERSION__,
  appBuildTime = __APP_BUILD_TIME__,
}: {
  appVersion?: string;
  appBuildTime?: string;
}) {
  const server = useQuery({ queryKey: ["server-version"], queryFn: fetchServerVersion, retry: false });
  const app = appVersion || "dev";
  const serverVersion = server.data?.version;
  const outdated = !!serverVersion && serverVersion !== "dev" && app !== "dev" && serverVersion !== app;

  return (
    <section className="surface flex flex-col gap-1 rounded-xl border p-4" aria-label="เวอร์ชันระบบ">
      <h2 className="text-sm font-semibold">เวอร์ชันระบบ</h2>
      <Row label="แอปบนเครื่องนี้" version={app} time={appBuildTime} />
      {server.data ? (
        <Row label="เซิร์ฟเวอร์" version={server.data.version || "dev"} time={server.data.build_time} />
      ) : (
        <div className="text-sm text-[var(--text-muted)]">เซิร์ฟเวอร์: {server.isError ? "ไม่ทราบ" : "กำลังโหลด..."}</div>
      )}
      {outdated && (
        <div role="status" className="text-sm text-amber-500">
          แอปบนเครื่องนี้ยังเป็นตัวเก่า กดปุ่มรีเฟรช ⟳ ด้านบน
        </div>
      )}
    </section>
  );
}
