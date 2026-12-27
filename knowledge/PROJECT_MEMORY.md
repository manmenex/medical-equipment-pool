# Project Memory (AI Snapshot)

**Purpose:** Stable current-state orientation for a new session
**Authority:** Summary only; linked authorities control if this snapshot drifts
**Update trigger:** A stable scope, architecture, or Roadmap fact changes
**Maintainer:** Documentation/Governance Engineer

## Current rules (read this first)

The consolidated, current rule list is the "Current rules at a glance (as of
2026-12-14)" section at the top of `docs/BUSINESS_RULES.md`. It covers states,
identifiers (D14/D27), HN (D1/D15/D29), dispatch/receipt (D8, D28 corrections
and the `voided` transaction status), Standby (D16/D25), daily reports and
forms, legacy sheet sync (D19-D22) and the export API. Per-decision history is
`docs/DECISION_LOG.md` (D1-D62 merged; D62 per-user Standby LINE layout; D61 N Smart loan state per Pool device; D49-D60 PM/CAL, Repair and Recall expansion; D48 passkey sign-in; D44 the Night shift of selected date D prints 20:00 D to 08:00 D+1 on the daily forms; D45 admin "อัพเดทระบบ" button delegates the Production GO per version to admin accounts; D46 30-day sign-in and admin sign-out on every device; D47 audited edit-checks correction; D43 demo/loan devices are excluded from the printed Equipment Verify Checklist and the printed/exported daily form "แบบบันทึกการเบิก-จ่าย Equipment Pool" (still visible in the app), and Standby per-ward count edits are saved per user and per shift (Night/Day), persist across dates until that user edits or presses "คืนค่าระบบ", with LINE text/Excel using the viewing/exporting user's values (amends D16/D40 storage); D42 the keying tool may report N Smart vs MEP mismatches (`POST /export/nsmart-mismatches`, `keying_report` scope, latest snapshot replaces the previous one), shown as a display-only list "ไม่ตรงกับ N Smart" in Reports; staff resolve through existing audited actions, no state change from this data, this system never calls N Smart; D41 defective devices need a reason (receipt and manual mark, ≤500 chars, no HN), pool staff may mark a defective device usable again (audited, optional note; not a repair workflow); D40 the Standby LINE ward selection is kept separately for Night and Day (edited counts already per date and cut-off), existing selection copied to both on migration; D39 admin may switch a device between pool and demo/loan; D37 the returning ward is stored as receipt_ward_id and used for the export receipt event, not transfer tracking; D36 the Standby LINE text is one of two different fixed templates by cut-off (Day / Night: own ward lists and order, date `dd/mm/yyyy` vs `d/m/yyyy`, Night has a blank line before BME, both end with BME / พร้อมใช้งาน / สายชาร์จ-Clamp / Pneumatic), zero shows "-", no Bed Alarms or source line in the LINE text (replaces the D35/#326 "same lines" wording); D35 the same tool may report N Smart per-type loan counts (`POST /export/type-counts`, `keying_report` scope; latest snapshot kept; Standby uses N Smart "ถูกยืม" for PNEUMATIC PUMP and the single type "ALARMS, OCCUPANCY, BED" ("Bed Alarms") in Excel + page (LINE text: only the pneumatic in-use number, D36), falls back to own count when older than 1 h) and amends D25 (Excel Stand By follows edits, system values in "ค่าระบบ", LINE text in sheet "ข้อความ LINE"); D34 the external keying tool may report keying status back (export-key scope `keying_report`, `POST /export/keying-status`), shown read-only per dispatch/receipt in Monitor and history, this system never calls N Smart; D30 long-outstanding read-only report,
D31 HN retention and monthly backups; D33 ward correction emits export events (compensating correction + new dispatch) once the dispatch is visible; D32 Item No QR also accepts the one hospital N Smart asset-page URL form, strict parse, URL never stored/logged/fetched). The sections below that predate
those decisions are history; where they conflict, the summary controls.

## Project purpose and boundary

Medical Equipment Pool is a browser/PWA system for Equipment Pool operators to
issue pool equipment to the first receiving ward and record receipt back. It
replaces an AppSheet spreadsheet process. It is not patient/bed tracking, ward-to-ward location tracking or
cleaning. **Since D49–D60 (2026-12-14)** it also grows PM/CAL, Repair and
Recall modules over N Smart data (N Smart stays the system of record, reached
only by a connector worker); plan in `docs/expansion/`.

Sources: `AGENTS.md`, `docs/BUSINESS_RULES.md`,
`knowledge/adr/ADR-001-equipment-pool-scope.md`.

## Stable domain rules

- Owner Governance 2026-11-25: optional patient HN on dispatch (encrypted at
  rest, masked, audited reveal, never in reports/exports/API/logs/sync);
  `dispatch_type`/`routine_round` removed from data entry (shift from event
  time); ward-first multi-equipment dispatch/receipt; three yes/no accessory
  checks per equipment (not a state); daily shift report planned (Roadmap
  PR26-PR30). Source: `docs/DECISION_LOG.md`.
- Owner Governance 2026-11-25 (second set): HN per equipment; receipt from a
  different ward accepted without warning; accessory checks default checked;
  D6 shift grace-window attribution (reporting only, PR30); D7 optional
  free-text ward contact name (PR27); D8 dispatch not blocked by status
  except decommissioned (PR31); D9 monitor page (PR32). Source:
  `docs/DECISION_LOG.md`.
- Owner Governance 2026-11-25 (third set): D10 Cryo-Cuff 6-item checklist
  (this equipment type only; items 1/2/3 map to the report columns); D11 cuffs
  counted per type, outstanding cuffs tracked until a "receive cuffs" step (not
  equipment, no state); D12 printed daily form shows the verbatim "ME.Code"
  column label (BCM Code value; label-only exception, ME Code is still not an
  identifier); D13 all pool staff may use Monitor and the HN reveal (audited).
  Source: `docs/DECISION_LOG.md`.
- Owner Governance 2026-12-06: D39 an administrator may switch a device's
  `equipment_source` between pool and demo/loan in any state (audited; identifier
  roles, four states and open transactions unchanged; BCM field corrected
  separately). Source: `docs/DECISION_LOG.md`.
- Owner Governance 2026-11-26: D14 demo/loan equipment (`equipment_source`;
  BCM Code field holds the serial for demo/loan only; excluded from the export
  API; admin return-to-owner flag, no fifth state; PR33); D15 open dispatch
  without HN = Standby, HN may be added later; D16 Standby summary page with
  editable audited numbers and "Copy text" (PR34). Source:
  `docs/DECISION_LOG.md`.

- Equipment states are exactly `AVAILABLE_AT_POOL`, `ISSUED_TO_WARD`,
  `UNAVAILABLE_DEFECTIVE`, and `DECOMMISSIONED`.
- Cleaning is a physical activity, not a lifecycle state or workflow.
- Transactions are `OPEN` or `CLOSED`, plus `VOIDED` for D28 corrections only (never an equipment state).
- Receipt uses a binary `usable` / `defective` outcome; backend services map
  the outcome to equipment state.
- BCM Code, Item Number, hospital Asset Number, and internal UUID have distinct
  roles. Existing hospital Item Number QR codes are preserved (they encode the hospital asset-page URL; D32). Asset Number is
  optional (unique when present, never fabricated; Governance 2026-10-21).
- The first receiving ward is recorded; later physical movements are not
  tracked. (D37: the ward chosen at return is also stored as `receipt_ward_id`,
  used for the export receipt event and display; return-time only, not transfer
  tracking.)
- The backend is authoritative for business rules and authorization.

Sources: `docs/BUSINESS_RULES.md`, `docs/HOSPITAL_DOMAIN_MODEL.md`,
`knowledge/adr/ADR-002-identifier-model.md`,
`knowledge/adr/ADR-005-transaction-model.md`,
`knowledge/adr/ADR-006-receipt-outcome-contract.md`.

## Architecture

React/TypeScript PWA frontend, FastAPI backend, PostgreSQL system of record,
async SQLAlchemy, and Alembic migrations. Audit records use the canonical audit
writer and validated request/correlation context. Production behavior must not
depend on SQLite test behavior or direct access to hospital-managed servers (the department host is
Owner-designated, not run by hospital IT).
Production runs on an Owner-designated department host under Docker
(Governance 2026-10-13). Cloudflare Tunnel + Access (PR25C) is the production
target but is not built; the CES-BCM UAT/demo host is reached through
Tailscale Funnel (Owner 2026-11-24).

PR18B adds one canonical, output-neutral `ExportDocument` model for all three
PR17 report families. Stable report identities, export metadata, deterministic
typed columns/rows, and schema invariants are centralized in that model.
Receive, Issue, and Equipment Verify Checklist builders reuse the existing
PR17 report semantics and bounded full-filtered query paths; export is not a
second reporting engine. Internal `GET /reports/{report_id}/print-data` maps
the model to a separate API DTO, enforces each report's supported filters, and
returns human-readable applied-filter metadata. Operator names resolve only
within the same transaction-referenced historical-operator information
boundary as `/report-options/operators`. Browser Print, PDF, and Excel remain
separate output adapters.

PR18C implements Browser Print as one dedicated Thai-first frontend adapter
over PR18B's `ExportDocument`/`print-data` foundation for Receive, Issue, and
Equipment Verify Checklist. It renders the backend-provided bounded full
filtered dataset, columns, ordering, metadata, and information boundaries
without reconstructing report rules on the frontend. Print requests remove
only pagination keys (`cursor` and `limit`); other declared filter parameters
remain available for backend validation. Required Noto Sans Thai weights 400
and 700 are checked independently and fail closed when a weight or the Font
Loading API is unavailable. A completed readiness result is accepted only for
the current document identity, preventing an asynchronous result from a stale
document from enabling Print.

PR18D implements backend PDF export as a synchronous WeasyPrint adapter
(`report_pdf_service.render_pdf`), consuming the same `ExportDocument` and
its own merged, backend-only Noto Sans Thai TTF assets (WeasyPrint 69.0 does
not reliably render the frontend's split `.woff2` unicode-range files, so the
backend renderer uses a separate merged font, approved by the Repository
Owner). PDF generation is bounded: `render_pdf_bounded` enforces a
concurrency limit and one total timeout covering both queue wait and active
rendering, with renderer-lifetime (not request-lifetime) concurrency
accounting, and the production Docker image is smoke-tested in CI. PR18E
implements backend Excel `.xlsx` export as a synchronous `openpyxl` adapter
(`report_xlsx_service.build_workbook_sync`, no new dependency — `openpyxl`
was already used for `.xlsx` import parsing and the legacy exporter), with
the same bounded-admission-control shape as PDF (`build_workbook_bounded`,
lighter constants than PDF since `openpyxl` has none of WeasyPrint's native
font-shaping/layout cost) and formula-injection protection centralized
through one write helper (`_write_cell`) that every worksheet string —
report rows and the metadata/filter block alike — passes through
unconditionally. Browser Print, PDF, and Excel are independent adapters over
the same `ExportDocument`; none reconstructs report rules, and none
introduced a database migration.

Sources: `docs/PROJECT_PLAYBOOK.md`, `docs/ARCHITECTURE_GUARDRAILS.md`,
`docs/ARCHITECTURE_DECISIONS.md`.

## Current baseline and Roadmap

Live status (baseline SHA, merged PRs, what is next) is owned by
[`docs/ROADMAP.md`](../docs/ROADMAP.md) and is deliberately not repeated here.
Durable facts as of the post-#150 state:

- Roadmap PR1-PR23 are complete (core workflow, four-state model, reports,
  printing/export, legacy import and reconciliation, cutover readiness).
- PR24 (deployment) is in progress. Code/tooling and local Windows Staging/UAT
  operation are evidenced
  (`docs/evidence/PR24D_LOCAL_STAGING_WINDOWS_VALIDATION.md`). PR24E (UAT),
  PR24F (Pilot) and PR24G (Go-Live) are not started. No Production Go decision
  has been authorized; only the Repository Owner authorizes Production.
- Production decision (Governance, 2026-10-13, `docs/DECISION_LOG.md`):
  Production runs on an Owner-designated department host (Windows 11 Pro,
  Docker), not managed cloud. The earlier managed-Staging plan is superseded;
  the system must stay managed-platform portable.
- Stage 1 (PR25A-E, in `docs/ROADMAP.md`): PR25A (Drive backup, #155), PR25B
  (read-only export API, #156), PR25D (offline design, #154) and the PR25E
  code slices (through #179) are merged; PR25C (Cloudflare) is not started.
  PR26-PR34 (Owner decisions of 2026-11-25/26) are merged. As of 2026-11-28
  the baseline was `e1e57cd` (#257); as of 2026-12-22 it is `093d7da` (#413),
  Alembic head `0060`, Owner decisions D1-D62. Stage 2 (PM/CAL →
  Repair → Recall modules with an N Smart connector) is approved as D49–D60
  (2026-12-14); PM/CAL PR1-PR4 are merged, the rest is not started. Stage 3 (replacing N Smart) is out of scope.
- Workflow (2026-10-13, `docs/PROJECT_WORKFLOW.md`): an Orchestrator plans,
  Sonnet implementers build, an Opus reviewer approves the exact green head
  SHA, and the Orchestrator squash-merges and reports to the Owner. Codex and
  ChatGPT are no longer part of the project. CI runs backend tests in
  parallel shards. Since 2026-12-13 ("Token budget", `docs/PROJECT_WORKFLOW.md`)
  PRs are sized into lanes S/M/L and merged only through
  `scripts/safe-merge.sh <pr> <sha>`, which re-checks head SHA, all 18 required
  check-runs and mergeability at merge time.
- Updates (D45, 2026-12-08): Settings has an admin-only "อัพเดทระบบ" card;
  pressing it is the Owner's delegated Production GO for the newest green
  base-branch version. The app only writes a request file; a host-side agent
  (`deployment/local-staging/update-agent.ps1`, installed with
  `install-update-agent.ps1`) runs `update-online.ps1`, which pulls
  CI-prebuilt GHCR images (workflow `Prebuilt images (GHCR)`) and falls back to
  a local build. Never use `update.ps1` to restart. D46 (2026-12-14): sign-ins
  last 30 days; administrators can revoke all of a user's sessions
  (`users.session_version`).
- Security baseline now includes self-service password change, a temporary
  first-login password enforced by the backend, and account lockout (#144,
  #148). Backups run hourly with tiered retention (#143); the RPO <= 1h target
  is not yet proven end to end.
- Demo/UAT host (Owner 2026-11-24, #191-#193): CES-BCM Windows host
  (`C:\MEP\app`, `deployment/local-staging`), external access via Tailscale
  Funnel instead of Cloudflare, updates through `update-online.ps1` with a
  GitHub ZIP; login lockout stays OFF (accepted risk, mitigations in
  `docs/DECISION_LOG.md`); admins cannot view passwords and use the admin
  reset (temporary password) instead; the legacy Google Sheet sync runs
  alongside the app; Production GO is not authorized. Cloudflare PR25C remains the
  production target and the lockout checklist applies there.
- Legacy history import (Owner 2026-11-25): PR21 validation is
  line-authoritative; header/line time gap <= 24h is not a finding, orphan
  order reference is a WARNING, ward conflict and gap > 24h stay ERRORs
  (`docs/DECISION_LOG.md`).

Roadmap numbers and GitHub PR numbers are independent. Legacy migration is
mandatory before Go-live.

PR18A Owner Decisions #1 and #3 are resolved and implemented by PR18B: export
covers every row matching the active filters up to the 5,000-row synchronous
bound, never only the visible cursor page. Owner Decision #2, branding
configuration ownership, remains open for the first future slice that depends
on it.

Sources: `docs/ROADMAP.md`,
`docs/audits/04-consolidated-implementation-plan.md`.

## Reporting and migration boundaries

Reporting distinguishes actual transaction time, `business_date`, and `shift`
in one model. Shift is not a lifecycle state and does not create separate
Day/Night tables.

Version 1 legacy migration includes Equipment Master plus only the AppSheet
equipment receive-data and equipment issue-data history sheets. Equipment
Verify Checklist history is excluded. PR20 imports BCM, Item Number, equipment
attributes, and existing hospital QR linkage, with equipment duplicate
detection and equipment-record validation. PR21 imports Receive and Issue
history, preserves legacy BME names for later user mapping, normalizes and maps
Ward values, detects duplicate transaction rows, and retains transaction source
references. PR22 performs cross-import validation, reconciliation, source
traceability verification, duplicate review, and unified legacy/new history
validation before Go-live.

## Working references

- Start with `docs/PROJECT_PLAYBOOK.md`.
- Use `knowledge/CONTEXT.md` for volatile current state.
- Use `knowledge/CHANGE_HISTORY.md` and `docs/DECISION_LOG.md` for history.
- Read `knowledge/BUG_LESSONS.md` before touching an area; add an entry in the PR that fixes a new bug.
- Use `docs/ROADMAP.md` for current status and `docs/OVERVIEW.md` for a non-technical summary.
