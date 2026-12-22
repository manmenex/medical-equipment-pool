"""Reusable audit-logging framework.

`record_audit_event` is the single entry point every call site (auth,
master data, equipment, and future roadmap PRs) should use to write an
audit row. It always goes through `app.crud.audit.create`, which only
flushes (never commits) — the caller's own transaction/commit decides
whether the audit row and the business change land together, so a
failure anywhere in that transaction rolls both back.

Authentication events (login/logout/refresh) are the one exception to
that atomicity: they use `record_best_effort_audit_event` instead, so a
transient audit-write failure can never turn a legitimate authentication
attempt into a 500 — see that function's docstring for the rationale.
"""

import logging
import uuid

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.crud import audit as audit_crud
from app.models.audit import AuditLog

logger = logging.getLogger(__name__)

# Audit action values — stable, machine-readable constants. Every call site
# uses one of these instead of an inline string literal, so the set of
# valid actions is discoverable and typo-proof in one place.
AUDIT_ACTION_CREATE = "create"
AUDIT_ACTION_UPDATE = "update"
AUDIT_ACTION_DELETE = "delete"
AUDIT_ACTION_STATUS_CHANGE = "status_change"
AUDIT_ACTION_LOGIN_SUCCESS = "login_success"
AUDIT_ACTION_LOGIN_FAILURE = "login_failure"
AUDIT_ACTION_LOGOUT = "logout"
AUDIT_ACTION_TOKEN_REFRESH = "token_refresh"

# Roadmap PR24D follow-up: an account crossed the consecutive-failure
# threshold and was locked (settings.LOGIN_LOCKOUT_MAX_ATTEMPTS). A
# distinct action rather than another login_failure, because "this account
# got locked" is what an administrator fielding a support call searches for
# -- burying it among the failures that caused it would make them
# reconstruct the event by counting rows. Carries no actor: a failed attempt
# has no authenticated actor (ADR-0001), and the locked account is the
# subject, not the agent.
AUDIT_ACTION_ACCOUNT_LOCKED = "account_locked"
# Roadmap PR9A (docs/archive/audits/03-hospital-equipment-pool-workflow-audit.md §7):
# a distinct action from AUDIT_ACTION_UPDATE -- this is a narrow, purpose-built
# correction of a transaction's ward_id, never a generic field update, and the
# audit trail should say so explicitly rather than reading as an
# undifferentiated "update".
AUDIT_ACTION_WARD_CORRECTION = "ward_correction"
# Roadmap PR29 (D1): one row per explicit "แสดง HN" reveal -- who, when, which
# transaction. The HN value is NEVER part of the row.
AUDIT_ACTION_HN_REVEAL = "hn_reveal"
# Roadmap PR33 (D14): administrator "คืนผู้ให้ยืม" of a demo/loan device.
AUDIT_ACTION_RETURN_TO_OWNER = "return_to_owner"
# D46: every session of a user was revoked (actor = who pressed it, entity = the
# target user). Never carries token values.
AUDIT_ACTION_SESSIONS_REVOKED = "sessions_revoked"
# D48: passkey registered / deleted / used to sign in (entity = the user; never
# carries credential ids, keys or challenges).
AUDIT_ACTION_PASSKEY_REGISTER = "passkey_register"
AUDIT_ACTION_PASSKEY_DELETE = "passkey_delete"
AUDIT_ACTION_PASSKEY_LOGIN = "passkey_login"
# D45: an administrator requested a system update (the version only).
AUDIT_ACTION_SYSTEM_UPDATE_REQUEST = "system_update_request"
AUDIT_ENTITY_SYSTEM_UPDATE = "system_update"
# Roadmap PR34 (D15): an HN added later to an existing open dispatch. Never
# carries the value (only has_hn / transaction id).
AUDIT_ACTION_HN_ADD = "hn_add"
# D31: one count-only entry per HN retention erase run (never values/ids).
AUDIT_ACTION_HN_ERASE = "hn_retention_erase"
# D29: one count-only entry per export response that contained HN (never the values).
AUDIT_ACTION_EXPORT_HN_READ = "export_hn_read"
# Roadmap PR12 (docs/audits/04-consolidated-implementation-plan.md Part F.1
# step 7): one audit_logs entry per import commit batch (who ran it, when,
# filename, aggregate row counts) -- deliberately not one entry per
# imported equipment row; see app.services.import_service.
AUDIT_ACTION_IMPORT = "import"
# Roadmap PR19A2 (docs/archive/design/PR19A_LEGACY_IMPORT_FOUNDATION_PLAN.md §3.5,
# §19): distinguished from the PR12 AUDIT_ACTION_IMPORT reuse above by
# entity_type (AUDIT_ENTITY_IMPORT_SESSION), not by a new action string --
# design §3.5 explicitly reuses "import" for a PR19A3 execute success. This
# constant is the recovery-claim event only, written inside /recover's own
# claim transaction (§9.3), never speculatively.
AUDIT_ACTION_IMPORT_RECOVERY = "import_recovery"
# §3.5/§19: a worker's own completion write (success or best-effort
# failure) affected zero rows because it was already superseded by a
# recovery claim or another completion. Written only once the loss is
# already confirmed, in a separate small transaction (TX3, §9.4.2 step 5),
# never speculatively and never causing or bypassing a fence.
AUDIT_ACTION_IMPORT_FENCE_LOST = "import_fence_lost"
# Roadmap PR19A3 (design §18/§19): one entry per session actually purged by
# retention cleanup, written in the same fenced redaction transaction as
# the session's own retention_purged_at/source_bytes_deleted_at UPDATE
# (§18) -- never speculatively, never for a claimed-but-not-yet-purged or
# fenced-out session (those write AUDIT_ACTION_IMPORT_FENCE_LOST instead).
AUDIT_ACTION_IMPORT_RETENTION_CLEANUP = "import_retention_cleanup"
# Roadmap PR20D (docs/archive/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md §14.3,
# §26): one entry per successfully persisted `EquipmentMasterDryRunPlan`,
# written by `EquipmentMasterAdapter.persist_dry_run_plan` inside the same
# transaction as the plan/rows insert -- never speculatively, never for a
# `plan_dry_run` evaluation that failed before persistence. `after`
# carries the new plan's id and summary counts only -- never raw source
# values (§26).
AUDIT_ACTION_IMPORT_DRY_RUN_PLAN_CREATED = "import_dry_run_plan_created"
# Roadmap PR20D (§14.4a): one entry per successful `POST
# .../dry-run-plan/{id}/confirm` -- written by the API layer (the plan
# confirmation endpoint owns its own transaction, distinct from
# `persist_dry_run_plan`'s).
AUDIT_ACTION_IMPORT_DRY_RUN_PLAN_CONFIRMED = "import_dry_run_plan_confirmed"

# Roadmap PR21E0. Written exactly once, on the first genuine creation of a
# `LegacyMigrationAuthority` row (`POST /legacy-migration-authorities`) --
# never on an idempotent retry that returns an already-existing row (the
# same `newly_confirmed`-gated discipline PR20D's own dry-run-plan confirm
# audit already established above).
AUDIT_ACTION_LEGACY_MIGRATION_AUTHORITY_APPROVED = "legacy_migration_authority_approved"

# Roadmap PR22D. Mutating a finding's human disposition is a distinct
# action from every other AUDIT_ACTION_* constant above -- never
# AUDIT_ACTION_UPDATE, matching AUDIT_ACTION_WARD_CORRECTION's own
# precedent comment for a narrow, purpose-built action name rather than a
# generic one. Written exactly once per successful disposition mutation,
# in the same transaction as the finding's own CAS `UPDATE` (mandatory,
# not best-effort -- see app.api.v1.legacy_reconciliation's PATCH
# endpoint, which commits both together or neither).
AUDIT_ACTION_RECONCILIATION_FINDING_DISPOSED = "reconciliation_finding_disposed"

# Roadmap PR22E. Written exactly once, on the first genuine creation of a
# `LegacyReconciliationSignOff` row (`POST .../sign-off`) -- never on a
# rejected attempt (stale version, incomplete review, requires_correction,
# already signed, coverage/evidence mismatch), mirroring
# AUDIT_ACTION_LEGACY_MIGRATION_AUTHORITY_APPROVED's identical
# creation-only discipline. Written in the same transaction as the
# sign-off INSERT (mandatory, not best-effort) -- see
# app.api.v1.legacy_reconciliation's POST .../sign-off endpoint, which
# commits both together or neither.
AUDIT_ACTION_RECONCILIATION_SIGNOFF = "reconciliation_signoff"

# Roadmap PR23B. Written exactly once, on the first genuine creation of a
# `CutoverReadinessRun` row (`POST /cutover-readiness-runs`) -- creation
# only, mirroring AUDIT_ACTION_LEGACY_MIGRATION_AUTHORITY_APPROVED's
# identical creation-only discipline.
AUDIT_ACTION_CUTOVER_READINESS_RUN_CREATED = "cutover_readiness_run_created"

# Roadmap PR23B. Written exactly once, when a `CutoverReadinessRun`
# transitions to `status = 'completed'` (its immutable evidence snapshot
# is captured) -- never on a rejected completion attempt (stale version,
# invalid evidence reference, mismatched sign-off/run pairing). Written
# in the same transaction as the completion `UPDATE` (mandatory, not
# best-effort) -- see `app.api.v1.cutover_readiness`'s completion
# endpoint, which commits both together or neither.
AUDIT_ACTION_CUTOVER_READINESS_RUN_COMPLETED = "cutover_readiness_run_completed"

# Roadmap PR23D. Written exactly once, on the first genuine creation of a
# `CutoverGoNoGoDecision` row (`POST .../decision`) -- never on a rejected
# attempt (stale version, superseded run, not completed, already decided,
# blocked by readiness, warnings not acknowledged), mirroring
# AUDIT_ACTION_RECONCILIATION_SIGNOFF's identical creation-only
# discipline. Written in the same transaction as the decision INSERT
# (mandatory, not best-effort) -- see `app.api.v1.cutover_readiness`'s
# decision endpoint, which commits both together or neither.
AUDIT_ACTION_CUTOVER_GO_NO_GO_DECISION_RECORDED = "cutover_go_no_go_decision_recorded"

# Audit entity-type values, same rationale as the actions above.
AUDIT_ENTITY_EQUIPMENT = "equipment"
AUDIT_ENTITY_USER = "user"
AUDIT_ENTITY_DEPARTMENT = "department"
AUDIT_ENTITY_WARD = "ward"
# Roadmap PR30: daily-report ward -> report-row mapping override.
AUDIT_ENTITY_REPORT_WARD_ROW = "report_ward_row"
# Roadmap PR34 (D16): standby summary edited values and charger/clamp baseline.
AUDIT_ENTITY_STANDBY_OVERRIDE = "standby_summary_override"
AUDIT_ENTITY_STANDBY_CONFIG = "standby_summary_config"
# D62: per-user Standby LINE text layout (save / reset); the free text itself is never logged.
AUDIT_ENTITY_STANDBY_LINE_LAYOUT = "standby_line_layout"
AUDIT_ENTITY_LOCATION = "location"
AUDIT_ENTITY_CATEGORY = "category"
AUDIT_ENTITY_AUTH = "auth"
# Admin-managed shared UI presets (app_settings); entity_id is None.
AUDIT_ENTITY_APP_SETTINGS = "app_settings"
# Roadmap PR9A: app.services.borrow_service.borrow/return_equipment predate
# this constants block and call app.crud.audit.create directly with the
# literal "borrow_transaction" string -- this constant is for the new
# ward-correction call site, which goes through record_audit_event (see that
# function's module docstring: "the single entry point every call site ...
# should use"), and intentionally reuses the same entity-type string so all
# three transaction-domain audit actions (borrow/return/ward_correction)
# group under one entity_type in audit_logs queries.
AUDIT_ENTITY_BORROW_TRANSACTION = "borrow_transaction"
# Roadmap PR19A2 (design §3.5): entity_type for every import-session audit
# event (recovery, fence-lost; PR19A3 later adds execute success and
# retention-cleanup under this same entity_type). entity_id is the
# import_sessions.id, never the import_jobs.id -- the session is the
# aggregate root (§3.1).
AUDIT_ENTITY_IMPORT_SESSION = "import_session"
# Roadmap PR21E0. entity_id is the LegacyMigrationAuthority.id -- a
# distinct aggregate root from ImportSession (§24.2 of the PR21 design:
# an authority is a governance-level identity, not an upload artifact).
AUDIT_ENTITY_LEGACY_MIGRATION_AUTHORITY = "legacy_migration_authority"
# Roadmap PR22D. entity_id is the LegacyReconciliationFinding.id -- a
# finding, not its owning run, is the aggregate root for this action
# (only the finding's own disposition fields change).
AUDIT_ENTITY_RECONCILIATION_FINDING = "reconciliation_finding"
# Roadmap PR22E. entity_id is the LegacyReconciliationSignOff.id -- the
# sign-off row itself is the aggregate root for this action (distinct
# from AUDIT_ENTITY_RECONCILIATION_FINDING above, which is per-finding).
AUDIT_ENTITY_RECONCILIATION_SIGNOFF = "reconciliation_signoff"
# Roadmap PR23B. entity_id is the CutoverReadinessRun.id -- the run
# itself is the aggregate root for both cutover-readiness audit actions
# above (creation and completion).
AUDIT_ENTITY_CUTOVER_READINESS_RUN = "cutover_readiness_run"
# Roadmap PR23D. entity_id is the CutoverGoNoGoDecision.id -- the
# decision row itself is the aggregate root for this action (distinct
# from AUDIT_ENTITY_CUTOVER_READINESS_RUN above, mirroring
# AUDIT_ENTITY_RECONCILIATION_SIGNOFF's identical distinction from
# AUDIT_ENTITY_RECONCILIATION_FINDING).
AUDIT_ENTITY_CUTOVER_GO_NO_GO_DECISION = "cutover_go_no_go_decision"

# Substrings matched case-insensitively against JSON keys in before/after
# payloads. Deliberately broad (e.g. "token" covers access_token,
# refresh_token, jti-adjacent fields) since an audit row is a permanent
# record — a false-positive redaction is far cheaper than a leaked secret.
_SENSITIVE_KEY_MARKERS = (
    "password",
    "passwd",
    "secret",
    "token",
    "jwt",
    "api_key",
    "apikey",
    "authorization",
    "cookie",
    "private_key",
)

_MASK = "***REDACTED***"


# Roadmap PR29: the patient HN (and its ciphertext) must never be persisted in
# an audit row. "has_hn" (a boolean indicator) is deliberately NOT masked.
_HN_KEYS = frozenset({"hn", "patient_hn", "hn_value", "hn_ciphertext"})


def _is_sensitive_key(key: str) -> bool:
    lowered = key.lower()
    return lowered in _HN_KEYS or any(marker in lowered for marker in _SENSITIVE_KEY_MARKERS)


def redact_sensitive(data):
    """Recursively mask sensitive values in a dict/list before persistence."""
    if isinstance(data, dict):
        return {
            key: (_MASK if _is_sensitive_key(key) else redact_sensitive(value))
            for key, value in data.items()
        }
    if isinstance(data, list):
        return [redact_sensitive(item) for item in data]
    return data


# audit_logs.user_agent is String(255) and client-controlled (an arbitrary
# request header) — never persisted unbounded or unsanitized.
_MAX_USER_AGENT_LENGTH = 255


def _sanitize_user_agent(value: str | None) -> str | None:
    if not value:
        return None
    cleaned = "".join(ch for ch in value if ch.isprintable()).strip()
    if not cleaned:
        return None
    return cleaned[:_MAX_USER_AGENT_LENGTH]


async def record_audit_event(
    db: AsyncSession,
    *,
    actor_user_id: uuid.UUID | None,
    action: str,
    entity_type: str,
    entity_id: uuid.UUID | None,
    before: dict | None = None,
    after: dict | None = None,
    request: Request | None = None,
) -> AuditLog:
    # request.client.host only — never a forwarded-for header, since this
    # deployment has no configured trusted-proxy chain to validate one
    # against (see ARCHITECTURE_DECISIONS.md, "Managed deployment
    # preferred": no fixed proxy topology is assumed yet).
    ip_address = request.client.host if request is not None and request.client else None
    user_agent = _sanitize_user_agent(request.headers.get("user-agent")) if request is not None else None
    request_id = getattr(request.state, "request_id", None) if request is not None else None
    correlation_id = getattr(request.state, "correlation_id", None) if request is not None else None

    return await audit_crud.create(
        db,
        user_id=actor_user_id,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        before_data=redact_sensitive(before),
        after_data=redact_sensitive(after),
        request_id=request_id,
        correlation_id=correlation_id,
        ip_address=ip_address,
        user_agent=user_agent,
    )


async def record_best_effort_audit_event(db: AsyncSession, **kwargs) -> None:
    """Authentication-event audit write that must never block authentication.

    Business-mutation audit writes (record_audit_event, used by master
    data and equipment) are deliberately mandatory: a failure there rolls
    back the business change, because the two are supposed to be one
    atomic unit of work. Authentication events are different — there is
    often no other business row to be atomic with, and a transient
    audit-subsystem failure must not be able to lock a legitimate user out
    of a working system. So this wraps the write in a SAVEPOINT: on
    success the audit row joins the caller's pending transaction exactly
    like record_audit_event's would; on failure it is rolled back to the
    savepoint (leaving the rest of the caller's transaction usable) and
    the failure is logged server-side, but never re-raised.
    """
    try:
        async with db.begin_nested():
            await record_audit_event(db, **kwargs)
    except Exception:
        logger.warning(
            "Failed to record authentication audit event (action=%s); "
            "continuing without blocking the authentication flow",
            kwargs.get("action"),
            exc_info=True,
        )


async def commit_best_effort(db: AsyncSession) -> None:
    """Commits an authentication-event transaction — the other half of the
    same best-effort boundary as record_best_effort_audit_event().

    That function only protects the audit *write* (inside its own
    SAVEPOINT); the caller's subsequent `db.commit()` sits outside that
    boundary, so a commit-time failure (e.g. a dropped connection) could
    still propagate and turn an already-decided authentication outcome — a
    successful login/logout/refresh, or a login failure about to raise
    InvalidCredentialsError — into an unrelated 500. This catches that too:
    on failure the session is rolled back so it's left usable, and the
    failure is logged server-side, but never re-raised. By the time this
    runs, the only pending changes are the audit row (and, for a successful
    login, last_login_at) — there is no other business validation left to
    protect, so making the commit itself best-effort here is safe.

    The rollback used to clean up after a failed commit is *itself*
    best-effort: whatever originally broke the commit (e.g. a dropped
    connection) could just as easily break the rollback attempting to use
    that same connection. If that happens, the original commit failure is
    still logged (rollback failing doesn't erase it), a second warning is
    logged for the rollback failure, and neither is re-raised — the
    decided authentication outcome must survive either way. When rollback
    itself fails, the session's underlying connection may no longer be
    usable for this session; the caller's request still completes
    normally, but a *subsequent* request gets a fresh session from the
    connection pool regardless (see app/db/session.py's per-request
    session lifecycle), so this does not leave the application stuck.
    Neither log message includes request/credential data — only the
    action name and exception info, matching the rest of this module's
    logging.
    """
    try:
        await db.commit()
    except Exception:
        logger.warning(
            "Failed to commit authentication audit transaction; "
            "continuing without blocking the authentication flow",
            exc_info=True,
        )
        try:
            await db.rollback()
        except Exception:
            logger.warning(
                "Failed to roll back authentication audit transaction after "
                "a commit failure; continuing without blocking the "
                "authentication flow",
                exc_info=True,
            )

# A password change is deliberately its OWN action rather than a generic
# AUDIT_ACTION_UPDATE on the user entity: "somebody changed a password" is a
# security event an auditor looks for by name, and burying it among ordinary
# profile edits makes it findable only by whoever already knows to look.
# Never records the old or new password, in any form.
AUDIT_ACTION_PASSWORD_CHANGE = "password_change"
