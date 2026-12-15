# Architecture Guardrails

**Purpose:** Concise prohibitions and invariants for design, implementation, and review
**Authority:** Summary of `AGENTS.md`, active decisions, and Roadmap boundaries; linked sources control detail
**Update trigger:** Approved domain, architecture, security, or Roadmap-boundary change
**Maintainer:** Architecture Owner

## Scope and domain

- Do not implement a later Roadmap PR early. Use the assigned section of
  [`audits/04-consolidated-implementation-plan.md`](audits/04-consolidated-implementation-plan.md)
  and the current-state summary in [`ROADMAP.md`](ROADMAP.md).
- Do not add an equipment identifier. The identifier model is closed at
  exactly four (internal UUID, BCM Code, Item No, Asset Number), each with
  one fixed role — see
  [`../knowledge/adr/ADR-002-identifier-model.md`](../knowledge/adr/ADR-002-identifier-model.md)
  and [`BUSINESS_RULES.md`](BUSINESS_RULES.md). A new identifier, a new
  identifier role, or merging two existing identifiers requires an ADR
  update, not an implementation PR.
- Do not create missing Role CRUD, User delete, or master-data update/delete
  endpoints solely to obtain audit coverage.
- Do not mix patient tracking into the Equipment Pool: no patient name, MRN,
  bed number, named borrower, or patient movement (the optional free-text ward contact name of Owner Governance 2026-11-25 second set, D7, is a ward staff name, not a borrower or patient). The single exception is an
  optional patient HN on a dispatch (Owner Governance 2026-11-25), which must:
  be stored only in the database, encrypted at rest at the application level
  with a key from the host `.env` (never in the repo, logs, or clear-text
  backups); be masked by default in every UI view and revealed only by an
  explicit "แสดง HN" click by an authenticated user, with every reveal audited
  (who/when/which transaction, never the HN value); never appear in any printed
  report, PDF, Excel/CSV export, log, notification, or legacy sheet sync/import,
  and appear in the read-only export API only under the single D29 exception
  (Owner Governance 2026-11-27: `hn`-scoped key created by an administrator,
  dedicated listener never mapped by the Funnel, allowlisted socket peer,
  audited, never logged); treat the offline queue/client storage as an HN
  surface (encrypted, cleared after sync, never logged); and not be
  searchable unless separately approved.
- Do not track inter-ward transfers. Record only the first receiving ward. (D37, 2026-12-06: the ward chosen at return is also stored as `receipt_ward_id` for the export receipt event and display; it is not transfer tracking.)
- Do not treat ward staff/requestors as application users. Authenticated
  Equipment Pool operators record transactions.
- Do not add a cleaning state, cleaning-complete action, or cleaning workflow.
- Do not change confirmed equipment states, transaction states, Shift Session,
  or Standby Snapshot concepts without approved governance.
  (Amended by Owner Governance 2026-11-27, D28: a third transaction status
  `voided` exists for audited corrections, set only through the dispatch/receipt
  services; equipment states remain exactly four. See `BUSINESS_RULES.md`,
  "Current rules at a glance".)
- Do not infer current workflow from confirmed future work. Current/future
  boundaries are defined in [`HOSPITAL_DOMAIN_MODEL.md`](HOSPITAL_DOMAIN_MODEL.md).

## Architecture and data integrity

- Do not create parallel audit, database-access, state-transition, or workflow
  mechanisms when an authoritative path exists.
- Do not bypass the dispatch/receipt services to change equipment status.
  Dispatch and receipt (`backend/app/services/borrow_service.py`) are the
  only paths that open or close a transaction or move equipment through
  `ISSUED_TO_WARD`; administrative/manual status maintenance uses a
  separate, narrower transition set and must never be used to simulate a
  dispatch or receipt. See [`BUSINESS_RULES.md`](BUSINESS_RULES.md)
  ("Dispatch/Return owns transaction lifecycle").
- Do not move transaction/commit boundaries casually. Identify all business,
  status-history, and audit writes that must succeed or fail together.
- Mandatory audit writers use the caller's `AsyncSession`, flush without an
  independent commit, and preserve atomic rollback.
- Do not edit applied migration history casually. Use additive-first revisions,
  preserve rows, and test real upgrade/downgrade paths.
- Do not rely on `Base.metadata.create_all()` as proof that historical Alembic
  revisions work; the current `0001_initial.py` behavior is tracked debt.
- Do not add unbounded collection reads, client-controlled stored values, or
  nondeterministic pagination.
- Do not invent server, network, SSH, database, or deployment access to
  hospital-managed infrastructure. Production runs on the Owner-designated
  department host under Docker (Governance 2026-10-13) and must remain
  managed-platform portable: no dependency on that host beyond what Docker
  Compose and the documented operations scripts provide.
- **Amended by D52 (2026-12-14):** N Smart (and any outside site: openFDA,
  ECRI) is reached only by a connector/worker process through this system's
  API with a scoped key; never from a web request path or the core app.
  N Smart writes go only through the audited command queue (shadow/live,
  administrator switch); the N Smart password lives only in host secrets.
  Module tables stay separate from Pool transaction tables, and the Pool perf
  checks must stay green. Do not store N Smart attachments (D54). The bullet
  below is kept as history.
- (History) Do not write to, call, or depend on a MEMS (N Smart). External tools may
  consume read-only export APIs; MEMS integration stays outside this system.
  (D34: the external tool may report keying status back through the
  `keying_report` export-key scope; D35: likewise N Smart's per-type loan
  counts via `POST /export/type-counts`, used by the Standby summary; this
  system stores and shows them, never calls N Smart.)
- Do not include unrelated refactoring in a focused feature, fix, migration, or security PR.

## Security and privacy

- Never commit credentials, PATs, JWTs, database passwords, private keys, or
  secret values. Examples and fixtures use clearly non-production placeholders.
- Never expose secrets through PR descriptions, logs, screenshots, test output,
  exception payloads, or audit before/after data.
- Central secret redaction is recursive and mandatory; endpoint authors are not
  the sole control.
- Unknown failed-login identifiers are not stored raw, deterministically hashed,
  or persisted in any enumerable/correlatable form. Actor and subject remain
  null for an unknown account. A keyed HMAC requires a separately approved
  secret-management and retention design and is not part of Roadmap PR3.
- Client request/correlation IDs and request metadata are bounded, validated,
  and safe for persistence. Do not trust proxy-forwarding headers without an
  explicit trusted-proxy design.

See the detailed audit decision in
[`adr/ADR-0001-canonical-audit-and-failed-login-identifiers.md`](adr/ADR-0001-canonical-audit-and-failed-login-identifiers.md).

## Evidence and environment

- Do not claim CI evidence when only local commands ran.
- Do not call SQLite evidence PostgreSQL evidence.
- Do not call code inspection an executed test.
- Do not claim deployment or production readiness without the corresponding
  environment, recovery, monitoring, and approval evidence.
- Machine-specific absolute paths, credentials, and transient environment state
  do not belong in permanent project instructions.
- Docker/test credentials remain development-only and untracked.
- Dependency vulnerabilities receive focused assessment; do not automatically
  broaden upgrades across unrelated packages.

## Change control

- Roadmap scope change → Governance PR.
- Architecture/security invariant change → Architecture Decision update and,
  when cross-cutting or high-risk, a detailed ADR.
- Status change → `ROADMAP.md` after the event (`ROADMAP_STATUS.md` is only a pointer).
- Historical finding → retain it; add current resolution elsewhere.
- Out-of-scope defect → document, assess severity, and route to a focused
  follow-up. Do not weaken tests or silently expand the current PR.

The full repository-wide domain list remains in [`AGENTS.md`](../AGENTS.md);
active rationale remains in
[`ARCHITECTURE_DECISIONS.md`](ARCHITECTURE_DECISIONS.md).
