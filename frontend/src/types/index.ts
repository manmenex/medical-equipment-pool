// Roadmap PR6 (HOSPITAL_DOMAIN_MODEL.md): the confirmed 4-state model.
// legacy_status (pre-migration 8-state value) is deliberately not declared
// here -- historical/rollback metadata only, never read by the frontend.
export type EquipmentStatus =
  | "available_at_pool"
  | "issued_to_ward"
  | "unavailable_defective"
  | "decommissioned";

// Roadmap PR10 (Role Model Consolidation): the confirmed 3-role model,
// replacing the legacy 5-role set (admin, biomedical_engineer, ward_nurse,
// transport_staff, viewer). See backend/app/models/user.py's ALL_ROLES for
// the single backend source of truth this type mirrors.
export type Role = "administrator" | "equipment_pool_staff" | "read_only";

export interface UserProfile {
  id: string;
  employee_code: string;
  full_name: string;
  email: string | null;
  role: Role;
  permissions: Record<string, unknown>;
  // True while this account is still using a password somebody else set
  // (the Administrator bootstrap's one-time password, or an Administrator
  // reset). The app keeps the user on the change-password screen until the
  // backend clears it.
  must_change_password: boolean;
}

// Roadmap PR33 (D14): where a device comes from. For demo/loan devices the
// `bcm_code` field holds the manufacturer serial number.
export type EquipmentSource = "pool" | "demo" | "loan";

export interface Equipment {
  id: string;
  asset_number: string | null;
  serial_number: string | null;
  equipment_name: string;
  category_id: string | null;
  brand: string | null;
  model: string | null;
  department_owner_id: string | null;
  current_location_id: string | null;
  status: EquipmentStatus;
  // bcm_code is the operator-facing identifier (display only here, See
  // ADR-003). item_no and qr_code_value are deliberately NOT declared on
  // this type -- item_no is an internal QR-resolution key the frontend
  // never reads or renders (See ADR-002), and the backend no longer
  // returns either in an operator-facing response.
  bcm_code: string | null;
  pm_due_date: string | null;
  cal_due_date: string | null;
  created_at: string;
  updated_at: string;
  // Roadmap PR33 (D14): optional so cached/legacy rows without them read as pool.
  equipment_source?: EquipmentSource;
  owner_company?: string | null;
  due_back_date?: string | null;
  has_charger?: boolean;
  has_clamp?: boolean;
  returned_to_owner_at?: string | null;
  // D61: latest N Smart loan state reported by the keying tool (list only).
  nsmart_loan?: NsmartLoan | null;
}

export interface NsmartLoan {
  // current=false: missing from the newest snapshot; read_at is the last-seen time.
  current?: boolean;
  state: "borrowed" | "returned" | null;
  slip_no: string | null;
  department: string | null;
  read_at: string;
}

// Roadmap PR5: the minimum data the BCM manual-search suggestion list
// needs to display a result and let the operator select it. Deliberately
// excludes item_no and every other equipment field.
export interface BcmSuggestion {
  id: string;
  bcm_code: string;
}

export interface EquipmentStatusHistoryItem {
  id: string;
  from_status: string | null;
  to_status: string;
  reason: string | null;
  changed_at: string;
  ward_name?: string | null;
}

// Roadmap PR7b: exactly two dispatch types, and the confirmed fixed
// four-round MVP schedule (docs/audits/04-consolidated-implementation-plan.md
// confirmed-requirements table). Do not add a named label for a round --
// none is confirmed; the value is the literal clock time itself.
export type DispatchType = "routine_round" | "on_demand";
export type RoutineRound = "06:00" | "11:00" | "15:00" | "21:00";

// Roadmap PR16 (docs/archive/design/PR16_REPORTING_FOUNDATION_PLAN.md §7/§8):
// mirrors the backend's `app.core.reporting_time.Shift` enum exactly --
// `business_date`/`shift` are always backend-computed (never invented or
// recalculated here); the frontend only ever sends/displays these two
// values verbatim.
export type Shift = "day" | "night";

// The closed, two-value `event` basis GET /transactions filters against
// (Roadmap PR16 Slice 3, §8): `dispatch` reads `borrowed_at`-derived
// fields, `receipt` reads `returned_at`-derived fields. Matches the
// backend's `Literal["dispatch", "receipt"]` exactly -- do not widen.
export type TransactionEventBasis = "dispatch" | "receipt";

// Roadmap PR8B (backend/app/models/transaction.py's ReceiptOutcome,
// knowledge/adr/ADR-006-receipt-outcome-contract.md): the confirmed binary
// receipt outcome -- the exact domain vocabulary
// docs/HOSPITAL_DOMAIN_MODEL.md's "Confirmed workflow" uses ("receipt
// outcome: usable" / "receipt outcome: defective"). This is a union, not a
// generic `string` -- do not widen it. The backend alone maps this value
// to an equipment lifecycle state (EquipmentStatus); the frontend must
// never submit a lifecycle state directly.
export type ReceiptOutcome = "usable" | "defective";

export interface TransactionOut {
  id: string;
  transaction_no: string;
  equipment: {
    id: string;
    asset_number: string | null;
    equipment_name: string;
    status: EquipmentStatus;
    bcm_code?: string | null;
    equipment_source?: EquipmentSource;
  };
  quantity: number;
  borrowed_at: string;
  // Roadmap PR7b: due_at is deliberately absent -- removed from the active
  // request/response contract (ADR-005 decision 3 already retired the
  // due-date/overdue workflow).
  returned_at: string | null;
  // Nullable going forward (Roadmap PR7b) -- no longer required or
  // accepted on dispatch; a pre-existing transaction may still have one.
  borrower_name: string | null;
  ward_id: string | null;
  dispatch_type: DispatchType | null;
  routine_round: RoutineRound | null;
  phone_number: string | null;
  // Roadmap PR8B: replaces condition_on_return. Strictly ReceiptOutcome |
  // null -- never one of the pre-PR8B legacy values (available/pm/
  // calibration/repair). Null both for a transaction not yet received and
  // for one received before this contract existed; see
  // legacy_condition_on_return below for that case.
  receipt_outcome: ReceiptOutcome | null;
  // Roadmap PR8B: a pre-PR8B transaction's original recorded value
  // (available/pm/calibration/repair), preserved verbatim, read-only.
  // Mutually exclusive with receipt_outcome -- never both non-null for the
  // same transaction. Never rendered as if it were a current-contract
  // outcome.
  legacy_condition_on_return: string | null;
  status: TransactionStatus;
  notes: string | null;
  // Roadmap PR31 (D8): read-only. close_reason is set only on a transaction
  // closed by re-dispatch (no receipt recorded); the flag marks a dispatch
  // made while the equipment was marked defective.
  close_reason?: string | null;
  dispatched_while_defective?: boolean;
  // Roadmap PR27/PR28: ward contact names, checklist snapshot (docs/api/ward-first-entry.md).
  dispatch_contact_name?: string | null;
  receipt_contact_name?: string | null;
  // D37: the ward the device was returned from (null = not recorded; dispatch ward applies).
  receipt_ward_id?: string | null;
  // D41: why the device was received as defective (null = none recorded).
  defect_reason?: string | null;
  checklist_kind?: ChecklistKind | null;
  dispatch_checks?: Checks | null;
  receipt_checks?: Checks | null;
  // Roadmap PR29 (D1): an HN is recorded. The HN itself is never in any list/detail
  // response; it is fetched only by the audited POST /transactions/{id}/reveal-hn.
  has_hn?: boolean;
  // Owner Governance 2026-11-27 (D28): set only when status === "voided".
  voided_at?: string | null;
  void_reason?: string | null;
  corrected_by_transaction_id?: string | null;
  dispatch_business_date?: string;
  dispatch_shift?: Shift;
  receipt_business_date?: string | null;
  receipt_shift?: Shift | null;
}

// D28: `voided` is a transaction status only, never an equipment state.
export type TransactionStatus = "open" | "closed" | "voided";

export interface CorrectionOut {
  transaction: TransactionOut;
  new_transaction: TransactionOut | null;
}

// Roadmap PR28 (D4/D10): accessory / Cryo-Cuff checklists (docs/api/ward-first-entry.md 2.2).
export type ChecklistKind = "standard" | "cryo_cuff";
export type CuffType = "back_hip_rib" | "knee" | "shoulder" | "ankle";
export type Cuffs = Record<CuffType, number>;
export interface StandardChecks {
  kind: "standard";
  screen_ok: boolean;
  charger_ok: boolean;
  clamp_ok: boolean;
}
export interface CryoCuffChecks {
  kind: "cryo_cuff";
  body_ok: boolean;
  charger_ok: boolean;
  lid_with_charger_ok: boolean;
  lid_without_charger_ok: boolean;
  hose_oring_ok: boolean;
  cuff_ok: boolean;
  cuffs: Cuffs;
}
export type Checks = StandardChecks | CryoCuffChecks;

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
  total: number;
}

// Roadmap PR17 Slice 2 (backend/app/schemas/transaction.py's
// ReportTransactionOut, docs/archive/design/PR17_OPERATIONAL_REPORTS_PLAN.md §8/
// §10.1/§11): the report-only response DTO for GET /reports/receive and
// GET /reports/issue -- never used by GET /transactions/GET
// /transactions/{id}, which continue returning TransactionOut unchanged.
// Extends TransactionOut with exactly two additional, read-only fields;
// the frontend must never infer or recompute either from borrowed_at/
// returned_at/status -- both are backend-derived display strings only.
//
// dispatch_business_date/dispatch_shift/receipt_business_date/receipt_shift
// (Roadmap PR16 Slice 2) already exist on the backend's TransactionOut and
// are inherited by ReportTransactionOut there, but are declared only here
// on the frontend (not on the frontend's own TransactionOut interface
// above, which has never mirrored them) -- scoping this addition to the
// new report type only, with zero effect on every existing TransactionOut
// fixture/usage elsewhere in the frontend. Read-only, backend-computed;
// never derived or recomputed here.
export interface ReportTransactionOut extends TransactionOut {
  dispatch_operator_display_name: string | null;
  receipt_operator_display_name: string | null;
  category_name?: string | null;
  dispatch_business_date: string;
  dispatch_shift: Shift;
  receipt_business_date: string | null;
  receipt_shift: Shift | null;
}

// Roadmap PR17 Slice 2 (backend/app/schemas/report_options.py's
// ReportOperatorOut): the bounded, report-scoped operator shape returned
// by GET /report-options/operators. Deliberately excludes employee_code/
// email/phone/role -- this is not, and must never become, a user-directory
// lookup (never call GET /users for this purpose).
export interface ReportOperatorOut {
  id: string;
  display_name: string;
  is_active: boolean;
}

export interface DashboardSummary {
  total: number;
  available_at_pool: number;
  issued_to_ward: number;
  unavailable_defective: number;
  decommissioned: number;
}

export interface CategoryBreakdownItem {
  category_id: string | null;
  category_name: string | null;
  count: number;
}

export interface CategoryBreakdown {
  total: number;
  items: CategoryBreakdownItem[];
}

export interface BorrowTrendPoint {
  date: string;
  count: number;
}

export interface TopBorrowedItem {
  equipment_id: string;
  asset_number: string | null;
  equipment_name: string;
  borrow_count: number;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  phone?: string | null;
}

export interface Ward {
  id: string;
  code: string;
  name: string;
  department_id: string | null;
  phone?: string | null;
}

// Roadmap PR25E slice B0/S0: bulk ward phone import (docs/api/master-data.md).
export type WardPhoneImportStatus =
  | "will_set"
  | "will_overwrite"
  | "skipped_existing"
  | "unchanged"
  | "unknown_ward"
  | "invalid_phone"
  | "duplicate_ward_name"
  | "ambiguous_ward";

export interface WardPhoneImportRow {
  ward_name: string;
  phone: string;
}

export interface WardPhoneImportRowResult {
  ward_name?: string | null;
  phone?: string | null;
  status: WardPhoneImportStatus;
  [key: string]: unknown;
}

export interface WardPhoneImportResponse {
  applied: boolean;
  counts: Partial<Record<WardPhoneImportStatus, number>>;
  results: WardPhoneImportRowResult[];
}

export interface Location {
  id: string;
  name: string;
  type: string | null;
}

export interface Category {
  id: string;
  name: string;
  default_pm_interval_days: number | null;
  default_cal_interval_days: number | null;
}

export interface ApiError {
  detail: string;
  code: string;
  status: number;
  // Present only on errors that carry machine-readable extras, e.g.
  // ACCOUNT_LOCKED: { max_attempts, lockout_minutes, locked_until (ISO UTC) }.
  details?: Record<string, unknown>;
}

// Roadmap PR9B (backend/app/schemas/transaction.py's WardCorrectionRequest):
// exactly the merged PR9A request contract -- ward_id and a mandatory
// reason, nothing else. The response is the existing TransactionOut above,
// reused as-is (see docs/api/transactions.md).
export interface WardCorrectionPayload {
  ward_id: string;
  reason: string;
}

// The stable, machine-readable `code` values this action's endpoint
// (POST /transactions/{id}/correct-ward) can return, per docs/api/
// ERROR_CODES.md and docs/api/transactions.md. Branch on this, never on
// the free-text `detail` (same convention Roadmap PR8C established for
// receipt errors -- see services/api.ts's apiErrorCode).
export type WardCorrectionErrorCode =
  | "FORBIDDEN"
  | "TRANSACTION_NOT_FOUND"
  | "INVALID_INPUT"
  | "WARD_CORRECTION_NOOP"
  | "WARD_CORRECTION_CONFLICT"
  | "VALIDATION_ERROR";

// Roadmap PR12 (Inventory Import, backend/app/services/import_service.py):
// per-row outcome of a parsed spreadsheet row. "skipped" is distinct from
// "failed" -- a skip means the row's BCM Code already exists in the
// database and update mode was off (not a data-quality problem with the
// row itself).
export type ImportRowStatus = "success" | "failed" | "skipped";

// Present only for a "success" row. Roadmap PR12 is update-only (see the
// backend module docstring): every successful row is an update to an
// existing equipment record matched by BCM Code -- import never creates
// new equipment.
export type ImportRowAction = "update";

export interface ImportRowResult {
  row_number: number;
  bcm_code: string | null;
  item_no: string | null;
  asset_id: string | null;
  status: ImportRowStatus;
  action: ImportRowAction | null;
  reason: string | null;
  equipment_id: string | null;
}

export interface ImportPreviewResponse {
  filename: string;
  total_rows: number;
  succeeded: number;
  failed: number;
  skipped: number;
  rows: ImportRowResult[];
}

// Roadmap PR12: `audit_log_id` is the one batch-level audit entry recorded
// for a commit -- never one entry per row.
export interface ImportCommitResponse extends ImportPreviewResponse {
  audit_log_id: string | null;
}

// Roadmap PR18B (backend/app/schemas/report_export.py's ReportIdentity):
// the three stable, closed report identities every PR18 output (print-data
// today; PDF/Excel in PR18D/PR18E) is keyed by. Not derived from a
// filename or localized title -- mirrors the backend enum's values exactly.
export type ReportIdentity = "receive-report" | "issue-report" | "equipment-verify-checklist";

// Roadmap PR18C (docs/archive/design/PR18_PRINTING_EXPORT_PLAN.md §7.2, backend
// PrintColumnOut/PrintRowOut/PrintFilterSummaryOut/PrintMetadataOut/
// PrintDocumentOut): the versioned print/export API contract returned by
// GET /reports/{report_id}/print-data. Mirrors the backend DTOs field for
// field -- the frontend must render this document as-is (stable column
// order, backend-resolved row values and filter summary) and must never
// recompute, re-sort, or re-filter any of it.
export type PrintValueType = "string" | "integer" | "decimal" | "date" | "datetime" | "boolean";

export type PrintValue = string | number | boolean | null;

export interface PrintColumnOut {
  key: string;
  label_th: string;
  value_type: PrintValueType;
}

export interface PrintRowOut {
  values: Record<string, PrintValue>;
}

export interface PrintFilterSummaryOut {
  label_th: string;
  value: string;
}

export interface PrintMetadataOut {
  report_identity: ReportIdentity;
  display_name_th: string;
  template_version: string;
  generated_at: string;
  generated_by_display_name: string;
  generated_by_user_id: string;
  timezone: string;
  applied_filters: PrintFilterSummaryOut[];
  row_count: number;
  filename_stem: string;
}

export interface PrintDocumentOut {
  metadata: PrintMetadataOut;
  columns: PrintColumnOut[];
  rows: PrintRowOut[];
}
