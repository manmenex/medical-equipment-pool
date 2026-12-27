import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";

import {
  canManageEquipmentMasterData,
  canReviewSyncConflicts,
  roleLabel,
  useAuth,
} from "@/hooks/useAuth";
import { fetchSyncConflicts } from "@/services/syncReview";
import { HealthAlertsBanner } from "@/components/HealthAlertsBanner";
import { PasskeySettings } from "@/components/PasskeySettings";
import { SignOutAllDevices } from "@/components/SignOutAllDevices";
import { ThemeSettings } from "@/components/ThemeSettings";
import { DeviceFontSettings } from "@/components/DeviceFontSettings";
import { ExportKeysSection } from "@/components/ExportKeysSection";
import { CollapsibleSection } from "@/components/CollapsibleSection";
import { PerfSection } from "@/components/PerfSection";
import { VersionCard } from "@/components/VersionCard";
import { SystemUpdateCard } from "@/components/SystemUpdateCard";
import { QuickPresetsSection } from "@/components/QuickPresetEditors";

type HubCard = { to: string; icon: string; title: string; description: string; badge?: number };

function HubCardLink({ card }: { card: HubCard }) {
  return (
    <Link
      to={card.to}
      className="surface flex flex-col gap-1 rounded-xl border p-3 hover:bg-black/5 dark:hover:bg-white/5"
    >
      <div className="text-sm font-medium">
        <span className="mr-2">{card.icon}</span>
        {card.title}
        {card.badge ? (
          <span
            aria-label={`รอตรวจสอบ ${card.badge} รายการ`}
            className="ml-2 rounded-full bg-status-repair px-2 py-0.5 text-xs text-white"
          >
            {card.badge}
          </span>
        ) : null}
      </div>
      <div className="text-xs text-[var(--text-muted)]">{card.description}</div>
    </Link>
  );
}

export function SettingsPage() {
  const { user } = useAuth();

  // Same role gates as the former sidebar entries (usability only; the
  // backend stays the authority).
  const reviewAllowed = canReviewSyncConflicts(user);
  const reviewCount = useQuery({
    queryKey: ["sync-conflicts-count"],
    queryFn: () => fetchSyncConflicts({ limit: 1 }),
    enabled: reviewAllowed,
    refetchInterval: 60_000,
    retry: false,
  }).data?.total;

  // The pages for moving from the old system (/imports, /reconciliation, /cutover-readiness)
  // are no longer listed (Owner 2026-12-27); they still open by address.
  const dataCards: HubCard[] = [
    ...(canManageEquipmentMasterData(user)
      ? [
          {
            to: "/admin",
            icon: "⚙️",
            title: "จัดการระบบ",
            description: "เครื่องมือ, Ward, ผู้ใช้, นำเข้าข้อมูล",
          },
        ]
      : []),
    ...(reviewAllowed
      ? [
          {
            to: "/sync-review",
            icon: "📨",
            title: "ตรวจสอบรายการออฟไลน์",
            description: "รายการออฟไลน์ที่ส่งไม่สำเร็จ",
            badge: reviewCount,
          },
        ]
      : []),
  ];

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <h1 className="text-lg font-semibold">ตั้งค่า</h1>

      <HealthAlertsBanner />

      <CollapsibleSection id="account" title="บัญชีผู้ใช้" hint={user?.full_name}>
        <div className="text-sm">{user?.full_name}</div>
        <div className="text-sm text-[var(--text-muted)]">{user ? roleLabel(user.role) : ""}</div>
        <Link
          to="/change-password"
          className="inline-block self-start rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm"
        >
          เปลี่ยนรหัสผ่าน
        </Link>
        <SignOutAllDevices />
      </CollapsibleSection>

      <PasskeySettings />

      <ThemeSettings />

      <DeviceFontSettings />

      <QuickPresetsSection />

      <ExportKeysSection />

      {dataCards.length > 0 && (
        <CollapsibleSection id="data-mgmt" title="การจัดการข้อมูล" hint="จัดการระบบ ตรวจรายการออฟไลน์">
          <div className="grid gap-2 sm:grid-cols-2">
            {dataCards.map((c) => (
              <HubCardLink key={c.to} card={c} />
            ))}
          </div>
        </CollapsibleSection>
      )}

      <PerfSection />

      <VersionCard />

      <SystemUpdateCard />
    </div>
  );
}
