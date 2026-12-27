# Project Overview

This repository implements the hospital Medical Equipment Pool MVP: a
system for tracking medical equipment as it is dispatched from a central
pool to hospital wards/departments and returned, replacing a prior
AppSheet-based process.

# Repository Layout

- `backend/` — FastAPI application (async SQLAlchemy, Alembic migrations,
  pytest test suite).
- `frontend/` — React/TypeScript web client.
- `docs/` — governance, workflow, and domain documentation; see "Source of
  Truth" below.
- `knowledge/` — durable architecture decisions (`adr/`) and their
  business rules/concepts, plus the AI-memory snapshot
  (`PROJECT_MEMORY.md`, `CONTEXT.md`, `CHANGE_HISTORY.md`).
- `docs/prompts/` — reusable, role-specific task prompts.

# Source of Truth

Start with `docs/PROJECT_PLAYBOOK.md`, which defines the detailed
authority hierarchy, roles, and reading sets. For a faster single-file
orientation, start with `knowledge/PROJECT_MEMORY.md` instead — it
summarizes the same facts and cites its sources.

This file owns permanent repository-wide rules and enforcement
guardrails — the boundaries a task must not cross. It states them
compactly below and points to the document that owns the full rule,
rationale, and update history for each. Task-specific instructions may
narrow work but cannot silently override a guardrail, business rule, or
Roadmap boundary; a real conflict requires an explicit Governance PR.
A separate Governance PR is required to change domain guardrails, business
rules, or Roadmap boundaries; process and workflow changes ride in the PR they
serve.

| Topic | Full detail |
|---|---|
| Business rules (equipment states, identifiers, cleaning, dispatch/receipt ownership) | [`docs/BUSINESS_RULES.md`](docs/BUSINESS_RULES.md) |
| Architecture invariants ("do not" list for design/implementation/review) | [`docs/ARCHITECTURE_GUARDRAILS.md`](docs/ARCHITECTURE_GUARDRAILS.md) |
| Full requirement-to-merge workflow and AI roles | [`docs/PROJECT_WORKFLOW.md`](docs/PROJECT_WORKFLOW.md) |
| Roadmap PR scope, order, current status | [`docs/ROADMAP.md`](docs/ROADMAP.md) |
| Domain terminology and confirmed-vs-future workflow narrative | [`docs/HOSPITAL_DOMAIN_MODEL.md`](docs/HOSPITAL_DOMAIN_MODEL.md) |
| Current process/tooling limitations | [`docs/KNOWN_LIMITATIONS.md`](docs/KNOWN_LIMITATIONS.md) |
| Full authority hierarchy and topic ownership | [`docs/PROJECT_PLAYBOOK.md`](docs/PROJECT_PLAYBOOK.md) |

# Domain Guardrails (compact — see `docs/BUSINESS_RULES.md` and `docs/ARCHITECTURE_GUARDRAILS.md` for full rationale)

- Only Equipment Pool staff record transactions; ward staff are not application users.
- Exactly four equipment identifiers (UUID, BCM Code, Item No, Asset Number), each with one fixed role. "ME Code" is retired and must not be used (sole exception: the verbatim printed-daily-form column label "ME.Code", which shows the BCM Code value; see `docs/BUSINESS_RULES.md`, D12). Narrow exception (Owner Governance 2026-11-26, D14): for demo/loan equipment only, the BCM Code field holds the manufacturer Serial Number (D27, 2026-11-27: or, for a device loaned from another hospital, that hospital's asset code, e.g. "BKN…"); identifier count and roles unchanged, see `docs/BUSINESS_RULES.md`.
- Exactly four equipment states; no cleaning state exists or may be added.
- Equipment receipt is one atomic usable/defective operation; cleaning is never tracked. (Owner Governance 2026-11-26, D17: the verbatim paper "Equipment Verify Checklist" may be printed for hand completion, pre-printed with ticks per D23 (2026-11-27); nothing from it is recorded.)
- Dispatch/receipt services own the transaction lifecycle; do not bypass them via manual status maintenance. (Owner Governance 2026-11-27, D28: audited undo/void/change-device/switch-action corrections add a `voided` transaction status, through those services only; see `docs/BUSINESS_RULES.md`.)
- Only the first receiving ward is recorded — no ward-to-ward transfer tracking. (Owner Governance 2026-12-06, D37: the ward chosen at return is also stored as `receipt_ward_id` and used for the export receipt event; it records where the device came back from at return time only, not transfers; see `docs/BUSINESS_RULES.md`.)
- No patient tracking beyond one optional dispatch field: Equipment Pool staff
  MAY record a patient HN on a dispatch, or add it later to an open dispatch
  (Owner Governance 2026-11-26, D15), under the mandatory safeguards below
  (Owner Governance 2026-11-25, `docs/DECISION_LOG.md`). No patient name, no
  other patient field, no HN search unless separately approved. HN is stored
  only in the database, encrypted at rest at the application level; masked by
  default in every UI view and revealed only by an explicit "แสดง HN" click
  with an audited reveal (never the value); HN never appears in any printed
  report, PDF, Excel/CSV export, read-only export API, log, notification, or
  legacy sheet sync/import. (Owner Governance 2026-11-27, D29: single exception —
  the export API may return HN only to an `hn`-scoped key whose socket-peer address
  is allowlisted, on a dedicated listener never mapped by the public Funnel, with count-only audit; see
  `docs/BUSINESS_RULES.md`.)
- **Amended by D50/D52 (Owner 2026-12-14):** PM/CAL, Repair and Recall are in
  scope as modules (plan: `docs/expansion/`). N Smart stays the system of
  record; this system reads from and writes to it **only through a separate
  connector worker** with an audited shadow/live command queue, one central
  N Smart account, and no stored attachments. The core app never calls N Smart
  or any outside site. See `docs/DECISION_LOG.md` D49–D60. The text below is
  kept as history.
- (History) No MEMS integration, no PM/calibration/recall workflow.
  "No MEMS integration" means this system never writes to, calls, or depends
  on a MEMS (N Smart). An external tool may read this system's read-only
  export API (and, D34/D35/D42/D61, report keying status, N Smart's per-type loan
  counts, N Smart mismatches and each Pool device's N Smart loan state back via the `keying_report` scope, which this system only stores and
  shows); that tool, not this system, owns any MEMS integration
  (Governance 2026-10-13, `docs/DECISION_LOG.md`). (D34: the external tool may report keying status back; this system stores and shows it, never calls N Smart.)

Do not introduce any of the above unless a task explicitly asks for it and cites the approving Governance PR/ADR.

# Confirmed Future Workflow Direction

Reporting metadata (`business_date` and `shift`) is planned for Roadmap PR16;
Day and Night are values in one model, not separate tables. Standby Snapshots
and any richer Shift Session workflow remain separate future work, with one
narrow carve-out: Owner Governance 2026-11-26 (D16) brings a derived-but-editable
Standby summary forward in Roadmap PR34; the broader Standby Snapshots / Shift
Session workflow stays future. Production
runs on an Owner-designated department host (Governance 2026-10-13), and the
system must stay portable to a managed platform. Do not build them ahead of their planned PR; do not
design current work to contradict or block them. See
[`docs/ROADMAP.md`](docs/ROADMAP.md) ("Confirmed future work") and
[`docs/ARCHITECTURE_DECISIONS.md`](docs/ARCHITECTURE_DECISIONS.md) for rationale.

# Scope Discipline

- Do not introduce future roadmap work ahead of its planned Pull Request.
- Do not implement features outside the scope assigned to the current task
  or Pull Request, even if they seem related or beneficial.
- When a task's scope is ambiguous, prefer the narrower interpretation and
  say what was left out.

# Git Discipline

- Keep Pull Requests small and focused on one objective.
- Do not bundle unrelated refactoring into a feature or fix PR.
- Follow the Pull Request ordering and dependencies defined in
  [`docs/ROADMAP.md`](docs/ROADMAP.md) and
  `docs/audits/04-consolidated-implementation-plan.md`.

# Testing Expectations

- Every implementation Pull Request should include tests covering its
  acceptance criteria (success paths and realistic failure paths).
- Every review should inspect the tests themselves, not just trust that a
  test suite exists or that the PR description says it passed.

# AI Roles and Workflow

A Claude orchestrator plans the work and splits it across implementer
agents (Sonnet, at most 5; Owner 2026-11-29), an Opus reviewer agent (1), and helper agents
for read-only or mechanical tasks (Haiku, at most 5). A PR merges when CI
is fully green on its exact head SHA and the reviewer approves that SHA
(small S-lane PRs: orchestrator self-review; see "Token budget" in
`docs/PROJECT_WORKFLOW.md`);
the orchestrator then asks the Repository Owner when to release it, merges it
at that time (Owner 2026-12-22) and reports to the Owner, who
sets direction and alone authorizes Production deployment (D45: delegated per version to admin accounts via the in-app "อัพเดทระบบ" button). One problem
gets at most 5 fix rounds before the approach must change, and 5 more
before it is escalated to the Owner. Process changes ride in the PR they
serve. Codex and ChatGPT are no longer part of this project. Full rules:
[`docs/PROJECT_WORKFLOW.md`](docs/PROJECT_WORKFLOW.md), which supersedes
older documents that still describe the previous pipeline.
