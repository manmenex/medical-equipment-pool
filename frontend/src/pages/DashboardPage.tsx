import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { StatCardsSkeleton } from "@/components/Skeleton";
import { useState } from "react";
import { Link } from "react-router-dom";

import { HealthAlertsBanner } from "@/components/HealthAlertsBanner";
import { StatCard } from "@/components/StatCard";
import { STATUS_LABELS } from "@/components/StatusBadge";
import { canDispatchOrReceiveEquipment, canManageEquipmentMasterData, useAuth } from "@/hooks/useAuth";
import { fetchSummary, type DashboardSource } from "@/services/dashboard";

// Dashboard & Equipment Status (unnumbered Post-PR11 frontend follow-up):
// the dashboard's job is to let staff understand current Equipment Pool
// status and reach frequent workflows quickly -- simple operational counts
// and quick actions only. No trend/frequency charts here (that analysis
// lives on ReportsPage.tsx, out of scope for this PR). No PM/Calibration
// widgets either (review PR40-H2, Roadmap PR13): docs/audits/04-consolidated-implementation-plan.md's
// PR13 entry retires these as "MVP-irrelevant dashboard/report elements" --
// the backend summary (services/dashboard.ts's DashboardSummary) no longer
// even returns pm_due_soon/cal_due_soon. The running total is kept; it is a
// plain count of the four confirmed statuses, not a maintenance-workflow
// concept.
interface QuickAction {
  to: string;
  icon: string;
  label: string;
}

// Review PR40-M1: "ดูประวัติรายการ" (view transaction
// history) promised a destination /reports does not provide -- it shows a
// dispatch-frequency chart and CSV/XLSX export, not a transaction list.
// Relabeled to accurately describe that destination; a real history surface
// is Roadmap PR13's scope, not built here.
const QUICK_ACTIONS: QuickAction[] = [
  { to: "/scan", icon: "📷", label: "สแกน QR" },
  { to: "/equipment", icon: "📋", label: "ดูรายการเครื่อง" },
  { to: "/reports", icon: "📊", label: "ดูรายงาน" },
];

// Dispatch/receipt quick actions are permission-gated the same way
// AppShell.tsx gates its own dispatch/receipt nav entries (canDispatchOrReceiveEquipment) --
// usability only, never a security boundary; the backend remains authoritative.
const DISPATCH_QUICK_ACTIONS: QuickAction[] = [
  { to: "/borrow", icon: "📤", label: "จ่ายเครื่อง" },
  { to: "/return", icon: "📥", label: "รับเครื่อง" },
];

const DEMO_LOAN_LINK = "/admin?tab=demoLoan";

function QuickActionLink({ to, icon, label }: QuickAction) {
  return (
    <Link
      to={to}
      className="surface flex min-h-[88px] flex-col items-center justify-center gap-1 rounded-xl border p-4 text-center transition hover:shadow-md"
    >
      <span className="text-2xl" aria-hidden="true">
        {icon}
      </span>
      <span className="text-sm font-medium">{label}</span>
    </Link>
  );
}

// Roadmap PR33 (D14): source filter chips for the counts.
const SOURCE_CHIPS: { value: DashboardSource; label: string }[] = [
  { value: "all", label: "ทั้งหมด" },
  { value: "pool", label: "Pool" },
  { value: "demo", label: "Demo" },
  { value: "loan", label: "ยืม" },
];

export function DashboardPage() {
  const { user } = useAuth();
  const [source, setSource] = useState<DashboardSource>("all");
  const canDispatchOrReceive = canDispatchOrReceiveEquipment(user);
  // Same gate AdminPage uses for its demo/loan tab (usability only).
  const canAddDemoLoan = canManageEquipmentMasterData(user);

  const {
    data: summary,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["dashboard", "summary", source],
    queryFn: () => fetchSummary(source),
    refetchInterval: 15000,
    placeholderData: keepPreviousData,
  });

  const breakdownLink = (status: string) => `/dashboard/breakdown?status=${status}&ownership=${source}`;
  const isEmpty = !isLoading && !isError && (summary?.total ?? 0) === 0;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-lg font-semibold">ภาพรวมระบบ</h1>

      <HealthAlertsBanner />

      <div role="group" aria-label="ประเภทเครื่อง" className="flex flex-wrap gap-2">
        {SOURCE_CHIPS.map((chip) => (
          <button
            key={chip.value}
            type="button"
            aria-pressed={source === chip.value}
            onClick={() => setSource(chip.value)}
            className={`rounded-full px-3 py-1 text-sm font-medium ${
              source === chip.value ? "bg-status-borrowed text-white" : "surface border"
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {isLoading && <StatCardsSkeleton />}

      {isError && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-status-repair">ไม่สามารถโหลดข้อมูลภาพรวมได้</p>
          <button
            type="button"
            onClick={() => refetch()}
            className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium"
          >
            ลองใหม่
          </button>
        </div>
      )}

      {isEmpty && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-[var(--text-muted)]">ยังไม่มีข้อมูลเครื่องมือในระบบ</p>
          {canAddDemoLoan && (source === "demo" || source === "loan") && (
            <Link to={DEMO_LOAN_LINK} className="rounded-lg bg-status-borrowed px-4 py-2 text-sm font-medium text-white">
              เพิ่มเครื่อง Demo/ยืม
            </Link>
          )}
        </div>
      )}

      {!isLoading && !isError && !isEmpty && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-8">
          <StatCard label="ทั้งหมด" value={summary?.total ?? 0} to={breakdownLink("all")} />
          <StatCard
            label={STATUS_LABELS.available_at_pool}
            value={summary?.available_at_pool ?? 0}
            to={breakdownLink("available_at_pool")}
            accentClassName="text-status-available"
          />
          <StatCard
            label={STATUS_LABELS.issued_to_ward}
            value={summary?.issued_to_ward ?? 0}
            to={breakdownLink("issued_to_ward")}
            accentClassName="text-status-borrowed"
          />
          <StatCard
            label={STATUS_LABELS.unavailable_defective}
            value={summary?.unavailable_defective ?? 0}
            to={breakdownLink("unavailable_defective")}
            accentClassName="text-status-repair"
          />
          <StatCard
            label={STATUS_LABELS.decommissioned}
            value={summary?.decommissioned ?? 0}
            to={breakdownLink("decommissioned")}
            accentClassName="text-status-out_of_service"
          />
        </div>
      )}

      <div>
        <div className="mb-2 text-sm font-medium text-[var(--text-muted)]">การดำเนินการด่วน</div>
        <div className="grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-3">
          {canDispatchOrReceive && <QuickActionLink {...DISPATCH_QUICK_ACTIONS[0]} />}
          {canDispatchOrReceive && <QuickActionLink {...DISPATCH_QUICK_ACTIONS[1]} />}
          {canAddDemoLoan && <QuickActionLink to={DEMO_LOAN_LINK} icon="➕" label="เพิ่มเครื่อง Demo/ยืม" />}
          {QUICK_ACTIONS.map((action) => (
            <QuickActionLink key={action.to} {...action} />
          ))}
        </div>
      </div>
    </div>
  );
}
