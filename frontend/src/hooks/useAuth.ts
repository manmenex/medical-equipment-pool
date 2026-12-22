import { useQuery } from "@tanstack/react-query";

import { fetchMe } from "@/services/auth";
import { tokenUserId, useAuthStore } from "@/store/authStore";
import type { Role, UserProfile } from "@/types";

/** Load the signed-in user's profile; an answer that arrives after a sign-out or a user
 * change is dropped, so it can never sit next to another user's token. */
export async function loadProfile(): Promise<UserProfile> {
  const profile = await fetchMe();
  const { accessToken, setUser } = useAuthStore.getState();
  const owner = accessToken ? tokenUserId(accessToken) : null;
  if (!accessToken || (owner !== null && owner !== String(profile.id))) throw new Error("SESSION_CHANGED");
  setUser(profile);
  return profile;
}

export function useAuth() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const storedUser = useAuthStore((s) => s.user);

  const query = useQuery({
    queryKey: ["me"],
    queryFn: loadProfile,
    enabled: Boolean(accessToken),
    initialData: storedUser ?? undefined,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  return {
    user: query.data ?? null,
    isAuthenticated: Boolean(accessToken),
    isLoading: query.isLoading,
  };
}

// Roadmap PR10 (Role Model Consolidation): Thai display labels for the
// confirmed 3-role model. Display-only -- the backend never sends or
// expects these strings, only the role value itself (see types/index.ts's
// Role).
const ROLE_LABELS: Record<string, string> = {
  administrator: "ผู้ดูแลระบบ",
  equipment_pool_staff: "เจ้าหน้าที่ Equipment Pool",
  read_only: "ผู้ใช้ทั่วไป (ดูอย่างเดียว)",
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

// ---------------------------------------------------------------------------
// Roadmap PR10 (Role Model Consolidation): centralized frontend capability
// layer mirroring backend/app/api/v1/deps.py's capability groups
// (EQUIPMENT_POOL_OPERATION_ROLES, ADMINISTRATOR_ONLY_ROLES,
// VIEW_AND_REPORT_ROLES) exactly. Every place in the frontend that decides
// whether to show or hide an action must call one of these functions --
// never compare user.role against a literal role string inline. None of
// this is a security boundary: it only hides an action the backend would
// reject with 403 anyway, so it exists purely for usability (don't offer a
// button that will fail), and every caller must still handle a 403
// response safely regardless of what these functions return (the backend
// remains the sole authority).
// ---------------------------------------------------------------------------

type RoleLike = Pick<UserProfile, "role"> | null | undefined;

function hasRole(user: RoleLike, ...roles: Role[]): boolean {
  return user != null && (roles as string[]).includes(user.role);
}

// Dispatch, receipt, ward correction, and marking equipment defective.
// Mirrors backend EQUIPMENT_POOL_OPERATION_ROLES.
export function canCorrectTransactionWard(user: RoleLike): boolean {
  return hasRole(user, "administrator", "equipment_pool_staff");
}

export function canMarkEquipmentDefective(user: RoleLike): boolean {
  return hasRole(user, "administrator", "equipment_pool_staff");
}

// Administrator-only capabilities. Mirrors backend ADMINISTRATOR_ONLY_ROLES.
export function canManageEquipmentMasterData(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

// D41: pool staff may mark a defective device usable again (audited status
// correction); decommissioning stays administrator-only.
export function canReactivateEquipment(user: RoleLike): boolean {
  return hasRole(user, "administrator", "equipment_pool_staff");
}

export function canDecommissionEquipment(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

export function canManageUsers(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

// Performance card (GET /admin/perf, administrator only; usability only).
export function canViewPerf(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

// D45: "อัพเดทระบบ" card (GET/POST /admin/update, administrator only; usability only).
export function canRunSystemUpdate(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

// Export API key administration (backend export_keys.py, administrator only).
export function canManageExportKeys(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

// Roadmap PR12 (Inventory Import): mirrors backend
// app.api.v1.inventory_import's ADMINISTRATOR_ONLY_ROLES gate.
export function canImportInventory(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

// Dispatch/receipt entry points (borrow/return). Read Only never performs
// these -- mirrors backend EQUIPMENT_POOL_OPERATION_ROLES (app.api.v1.borrow.
// BORROW_ROLES).
export function canDispatchOrReceiveEquipment(user: RoleLike): boolean {
  return hasRole(user, "administrator", "equipment_pool_staff");
}

// Roadmap PR19B (Legacy Import Frontend Skeleton): mirrors the now-merged
// PR19A backend's real authorization boundary -- every
// /import-sessions endpoint (backend/app/api/v1/import_sessions.py) is
// gated by ADMINISTRATOR_ONLY_ROLES, the same tier as canImportInventory's
// PR12 precedent. This is a usability-only mirror of that backend rule,
// not the enforcement boundary itself -- the backend remains the real
// authority.
export function canManageLegacyImport(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

// Roadmap PR22F (Reconciliation Frontend Integration): mirrors the merged
// PR22D/PR22E backend's real authorization boundary exactly --
// VIEW_AND_REPORT_ROLES for every GET (run/finding/sign-off reads),
// ADMINISTRATOR_ONLY_ROLES for the two mutations (disposition, sign-off).
// As with every capability helper in this file, this is usability-only:
// it decides whether to show/hide a control, never whether a request is
// actually allowed -- every mutation call site must still handle a
// backend 403 safely regardless of what these return, and must still
// submit every mutation to the backend and honor its response (never a
// frontend-side re-implementation of PR22E's eight sign-off
// preconditions or PR22D's disposition rules).
export function canReviewReconciliation(user: RoleLike): boolean {
  return hasRole(user, "administrator", "equipment_pool_staff", "read_only");
}

export function canSetReconciliationDisposition(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

export function canSignOffReconciliation(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

// Roadmap PR23E (Cutover Readiness Frontend / Operator Workflow): mirrors
// the merged PR23B/C/D backend's real authorization boundary exactly --
// VIEW_AND_REPORT_ROLES for every GET (run/gate-evaluation/decision
// reads), ADMINISTRATOR_ONLY_ROLES for the one mutation (recording a
// Go/No-Go decision). As with every capability helper in this file, this
// is usability-only: it decides whether to show/hide a control, never
// whether a request is actually allowed -- every mutation call site must
// still handle a backend 403 safely regardless of what this returns, and
// must still submit the decision to the backend and honor its response
// (never a frontend-side re-implementation of PR23D's own fresh Gate A-F
// re-evaluation, blocker rejection, or warning-acknowledgement checks).
export function canReviewCutoverReadiness(user: RoleLike): boolean {
  return hasRole(user, "administrator", "equipment_pool_staff", "read_only");
}

export function canRecordCutoverDecision(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

// Admin-managed shared quick-ward chips and correction reason presets (usability only).
export function canManageQuickPresets(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

// Roadmap PR25E slice S0: ward/department phone edit and bulk import.
// Mirrors backend ADMINISTRATOR_ONLY_ROLES; usability only.
export function canManageWardPhones(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

// PR25E S5 (D3): offline-sync conflict review. Mirrors backend B4 roles
// (Administrator and Equipment Pool Staff; Read Only gets 403). Usability only.
export function canReviewSyncConflicts(user: RoleLike): boolean {
  return hasRole(user, "administrator", "equipment_pool_staff");
}

// Admin system-health banner (GET /system/health-alerts). Mirrors backend
// ADMINISTRATOR_ONLY_ROLES; usability only.
export function canViewHealthAlerts(user: RoleLike): boolean {
  return hasRole(user, "administrator");
}

// D52 PM/CAL PR4: add or cancel a PM/CAL reschedule. Mirrors backend EQUIPMENT_POOL_OPERATION_ROLES.
export function canReschedulePmcal(user: RoleLike): boolean {
  return hasRole(user, "administrator", "equipment_pool_staff");
}
