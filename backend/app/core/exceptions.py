class DomainError(Exception):
    code = "DOMAIN_ERROR"
    status_code = 400

    def __init__(self, message: str, details: dict | None = None):
        self.message = message
        # Optional machine-readable extras; serialized as `details` only
        # when present, so every existing error response is unchanged.
        self.details = details
        super().__init__(message)


class PasswordChangeRequiredError(DomainError):
    code = "PASSWORD_CHANGE_REQUIRED"
    status_code = 403


class EquipmentNotFoundError(DomainError):
    code = "EQUIPMENT_NOT_FOUND"
    status_code = 404


class EquipmentNotAvailableError(DomainError):
    code = "EQUIPMENT_NOT_AVAILABLE"
    status_code = 409


class EquipmentReturnedToOwnerError(EquipmentNotAvailableError):
    """Roadmap PR33 (D14): demo/loan equipment that was returned to its owner
    is blocked from dispatch (like DECOMMISSIONED), under its own code."""

    code = "EQUIPMENT_RETURNED_TO_OWNER"


class DispatchStatusWarningError(EquipmentNotAvailableError):
    """Roadmap PR31 (D8): dispatch of equipment that is already dispatched or
    marked defective needs explicit operator confirmation
    (``acknowledge_status_warning``). A subclass of EquipmentNotAvailableError
    so the offline sync engine files an unacknowledged op under its existing
    conflict/review path; ``details`` says what is wrong so the UI can warn.
    Decommissioned equipment is never a warning: it raises the plain
    EquipmentNotAvailableError."""

    code = "DISPATCH_STATUS_WARNING"


class EquipmentStatusChangedError(EquipmentNotAvailableError):
    """Roadmap PR31 review: the equipment's status changed (e.g. a manual
    decommission) between this request's read and its conditional status
    UPDATE. Nothing is written; the caller refreshes and decides again."""

    code = "EQUIPMENT_STATUS_CHANGED"


class DispatchWarningStaleError(EquipmentNotAvailableError):
    """Roadmap PR31 review: the operator acknowledged a warning about a
    specific open transaction (``expected_open_transaction_id``) that is no
    longer the equipment's current open transaction (or no longer exists)."""

    code = "DISPATCH_WARNING_STALE"


class HnUnavailableError(DomainError):
    """Roadmap PR29: the HN encryption key is missing/invalid (HN cannot be
    written or read) or the stored value cannot be decrypted with it."""

    code = "HN_UNAVAILABLE"
    status_code = 503


class HnNotRecordedError(DomainError):
    code = "HN_NOT_RECORDED"
    status_code = 404


class HnErasedError(DomainError):
    """D31: the HN was erased by the 2-year retention job (hn_recorded stays true)."""

    code = "HN_ERASED"
    status_code = 410


class HnAlreadyRecordedError(DomainError):
    """Roadmap PR34 (D15): an HN can be added only once; replacing is refused."""

    code = "HN_ALREADY_RECORDED"
    status_code = 409


class TransactionNotOpenError(DomainError):
    """Roadmap PR34 (D15): an HN can be added only to an OPEN dispatch."""

    code = "TRANSACTION_NOT_OPEN"
    status_code = 409


class TransactionNotFoundError(DomainError):
    code = "TRANSACTION_NOT_FOUND"
    status_code = 404


class TransactionAlreadyReturnedError(DomainError):
    """Raised for a genuine sequential repeat receipt: the transaction's
    ``status`` was already not ``OPEN`` *before* this request's own read
    (app.services.borrow_service.return_equipment's Case A) -- e.g. a
    reload/re-submit of a receipt form after the receipt already
    completed. See ReceiptRaceLostError for the sibling case this request
    must not be confused with."""

    code = "TRANSACTION_ALREADY_RETURNED"
    status_code = 409


class TransactionClosedByRedispatchError(TransactionAlreadyReturnedError):
    """Roadmap PR31 review: a receipt was attempted on a transaction the
    dispatch service closed by re-dispatching the equipment (no receipt was
    ever recorded for it). Distinct code so the UI does not claim it was
    "already returned"; still a TransactionAlreadyReturnedError for the
    sync engine's conflict handling."""

    code = "TRANSACTION_CLOSED_BY_REDISPATCH"


class TransactionVoidedError(TransactionAlreadyReturnedError):
    """D28: the transaction was voided by a correction; no receipt or further
    correction applies to it. Subclass of TransactionAlreadyReturnedError so
    the offline sync engine files a receipt for it under its conflict path."""

    code = "TRANSACTION_VOIDED"


class ReceiptRaceLostError(DomainError):
    """Roadmap PR8C (knowledge/adr/ADR-006-receipt-outcome-contract.md's
    "Not decided here"): raised when this request's own read observed the
    transaction as OPEN, but a concurrent request won Roadmap PR8A's
    conditional-close race and closed it first -- app.services.
    borrow_service.return_equipment's Case B. Deliberately a distinct
    class/code from TransactionAlreadyReturnedError: the requester did
    nothing wrong here (no prior receipt existed when they submitted
    theirs), so "this transaction has already been returned" would be an
    inaccurate description of the cause, even though the HTTP status
    (409 Conflict) is the same for both -- see docs/design/
    PR8_IMPLEMENTATION_PLAN.md Section 6."""

    code = "RECEIPT_RACE_LOST"
    status_code = 409


class DuplicateError(DomainError):
    code = "DUPLICATE"
    status_code = 409


class ResourceNotFoundError(DomainError):
    code = "RESOURCE_NOT_FOUND"
    status_code = 404


class InvalidInputError(DomainError):
    code = "INVALID_INPUT"
    status_code = 400


class ChecklistKindMismatchError(InvalidInputError):
    """Roadmap PR28 (D4/D10): the submitted checklist ``kind`` does not match
    the equipment's checklist kind (``equipment_categories.checklist_kind``)."""

    code = "CHECKLIST_KIND_MISMATCH"


class CuffReturnExceedsOutstandingError(DomainError):
    """Roadmap PR28 (D11): more cuffs of a type would be returned than are
    outstanding for the transaction (outstanding never goes negative)."""

    code = "CUFF_RETURN_EXCEEDS_OUTSTANDING"
    status_code = 409


class CuffReceiveNotAllowedError(DomainError):
    """Roadmap PR28 (D11): cuffs can be received separately only after the
    device receipt (or after the transaction was closed by re-dispatch)."""

    code = "CUFF_RECEIVE_NOT_ALLOWED"
    status_code = 409


class MalformedQrCodeError(DomainError):
    """Raised when a scanned QR payload cannot be read as a valid Item No.

    Deliberately a 400 DomainError (client-side/input problem — the scanner
    picked up something that isn't one of this hospital's equipment QR
    labels), never a 404 EquipmentNotFoundError (which means the QR *was*
    a well-formed Item No but no equipment record matches it).
    """

    code = "MALFORMED_QR_CODE"
    status_code = 400


class InvalidStatusTransitionError(DomainError):
    """Raised when a status change would move equipment between states its
    caller's transition authority does not allow (e.g. DECOMMISSIONED ->
    any; AVAILABLE_AT_POOL -> AVAILABLE_AT_POOL; or, from the generic
    admin/BME endpoint specifically, any transition into or out of
    ISSUED_TO_WARD, which is dispatch/receipt-only). See
    app.models.equipment.DISPATCH_RECEIPT_TRANSITIONS and
    .MANUAL_LIFECYCLE_TRANSITIONS.
    """

    code = "INVALID_STATUS_TRANSITION"
    status_code = 409


class WardCorrectionNoOpError(DomainError):
    """Roadmap PR9A (docs/archive/audits/03-hospital-equipment-pool-workflow-audit.md
    §7 "Ward Recording Rules"): raised when a ward-correction request's
    ``ward_id`` equals the transaction's current ``ward_id`` at the moment
    it was read. Not an error about the target ward or the transaction --
    the request is well-formed and both reference real rows -- it is
    rejected because applying it would not correct anything: there is no
    prior-vs-corrected distinction to record, and writing an audit entry
    for a no-op would misrepresent that a change happened. Deliberately a
    distinct code from ``TRANSACTION_ALREADY_RETURNED``/
    ``RECEIPT_RACE_LOST`` (Roadmap PR8C) -- this is a same-ward no-op, not
    a receipt-flow conflict, and must not be confused with either."""

    code = "WARD_CORRECTION_NOOP"
    status_code = 409


class WardCorrectionConflictError(DomainError):
    """Roadmap PR9A: raised when this request's conditional ward-correction
    update affected zero rows -- the transaction's ``ward_id`` was no
    longer the value this request read at the start (a concurrent
    correction won first). Mirrors ``ReceiptRaceLostError``'s
    conditional-UPDATE-loses-the-race shape (Roadmap PR8A/PR8C) applied to
    a different column, but is deliberately a distinct code: reusing a
    receipt-flow code here would misdescribe the cause to a caller
    inspecting the response, and the two flows must remain independently
    evolvable. The requester did nothing wrong -- their read was accurate
    when taken -- so the caller should refresh the transaction and decide
    whether to resubmit against the new current state, not retry blindly."""

    code = "WARD_CORRECTION_CONFLICT"
    status_code = 409


class ExportTooLargeError(DomainError):
    """Roadmap PR18B (docs/archive/design/PR18_PRINTING_EXPORT_PLAN.md §8/§18/§23,
    Owner Decision #3): raised when a bulk report export/print request's
    full matching-row count exceeds the approved synchronous row limit
    (``app.services.report_export_service.MAX_EXPORT_ROWS``). Deliberately
    rejects the whole request rather than silently truncating -- a
    truncated hospital operational report that looks complete would be
    worse than an explicit refusal (design §8). The caller should narrow
    the applied filters (date range, ward, category, etc.) and retry."""

    code = "EXPORT_TOO_LARGE"
    status_code = 422


class PdfRenderTimeoutError(DomainError):
    """Roadmap PR18D review 4838921407 (H1): design §18 requires PDF
    rendering to have "explicit time, memory, and concurrency bounds" and
    for a request exceeding a configured limit to "fail before rendering
    [completes]; it is never silently truncated." Raised by
    ``app.services.report_pdf_service.render_pdf_bounded`` when a single
    render does not complete within ``RENDER_TIMEOUT_SECONDS``. `503`
    (not a `4xx`) because the request itself was well-formed -- rendering
    is a transient resource condition the caller can retry, not a client
    input problem."""

    code = "PDF_RENDER_TIMEOUT"
    status_code = 503


class XlsxRenderTimeoutError(DomainError):
    """Roadmap PR18E review round 1 (H2): mirrors `PdfRenderTimeoutError`'s
    rationale for the Excel adapter -- design §18 requires "explicit time,
    memory, and concurrency bounds" for every renderer, not only PDF.
    Raised by ``app.services.report_xlsx_service.build_workbook_bounded``
    when a single `.xlsx` generation (including time spent queued for
    renderer capacity) does not complete within
    ``RENDER_TIMEOUT_SECONDS``. `503` (not a `4xx`) because the request
    itself was well-formed -- generation capacity is a transient resource
    condition the caller can retry, not a client input problem."""

    code = "XLSX_RENDER_TIMEOUT"
    status_code = 503


class ConflictError(DomainError):
    """Generic safe fallback for an IntegrityError that could not be classified.

    Used only when the underlying database driver gives us no reliable way
    to tell whether a constraint violation was a duplicate key, a bad
    reference, or something else — see app.core.db_errors.
    """

    code = "CONFLICT"
    status_code = 409


class ImportSessionNotFoundError(DomainError):
    """Roadmap PR19A1 (docs/archive/design/PR19A_LEGACY_IMPORT_FOUNDATION_PLAN.md
    §23) — the session id in the path does not exist."""

    code = "IMPORT_SESSION_NOT_FOUND"
    status_code = 404


class ImportSessionInvalidStateError(DomainError):
    """§23 — the requested operation is invalid from the session's current
    status. One consolidated code per class of problem, per §23 — the
    `detail` string carries the specifics (e.g. which status was expected)."""

    code = "IMPORT_SESSION_INVALID_STATE"
    status_code = 409


class ImportSourceMismatchError(DomainError):
    """§15.2 — a source registration/correction's identity fingerprint
    differs from what is already frozen for this session, or a CAS
    correction attempt lost the race to a concurrent freeze. The row is
    never mutated in either case."""

    code = "IMPORT_SOURCE_MISMATCH"
    status_code = 409


class ImportSourceNotRegisteredError(DomainError):
    """Roadmap PR19A2 (design §6, §23) — `validate` was called with no
    `ImportSource` row registered for this session at all. Checked before
    any CAS transition is attempted, per §6's validation-gate contract."""

    code = "IMPORT_SOURCE_NOT_REGISTERED"
    status_code = 409


class ImportSourceRegistrationMethodNotAllowedError(DomainError):
    """Roadmap PR20A (docs/archive/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md
    §6.2) — the existing metadata-only `POST /import-sessions/{id}/source`
    endpoint was called for a session whose `dataset_type` requires the
    single authoritative, server-checksummed upload path (`POST
    /import-sessions/{id}/source/upload`) instead. Raised as the very
    first step of the existing handler, before any CRUD call, so no
    database write is reachable — a metadata-only registration can never
    leave this dataset_type in a `registered` state with no durable blob
    behind it. Every other `dataset_type` is completely unaffected."""

    code = "IMPORT_SOURCE_REGISTRATION_METHOD_NOT_ALLOWED"
    status_code = 409


class ImportRecoveryRequiredError(DomainError):
    """Roadmap PR19A2 (design §9) — a mutating call hit a stale lease
    (pre-check: the session is `*_RUNNING` and its job's lease has already
    expired), or a completion write lost its own fencing check after the
    fact (post-check, §9.4.2 step 5). Never raised for a cleanly-recorded
    failure (§9.4.2 step 8) or for `TX2` infrastructure failure (§9.4.2
    step 7, which is a generic 500 instead)."""

    code = "IMPORT_RECOVERY_REQUIRED"
    status_code = 409


class ImportAttemptInProgressError(DomainError):
    """Roadmap PR19A2 (design §7, §17) — a concurrent request currently
    holds the running claim for this phase (the session is already
    `*_RUNNING` and its lease has not expired)."""

    code = "IMPORT_ATTEMPT_IN_PROGRESS"
    status_code = 409


class ImportAdapterNotRegisteredError(DomainError):
    """Roadmap PR19A2 (design §23) — no `ImportAdapter` is registered for
    this session's `dataset_type`. Production ships with an empty adapter
    registry (§26: no concrete parser in this foundation), so this is
    reachable for every real `dataset_type` until a future concrete-adapter
    slice registers one."""

    code = "IMPORT_ADAPTER_NOT_REGISTERED"
    status_code = 422


class ImportAdapterNotImplementedError(DomainError):
    """Roadmap PR19A3 (design §23) — an `ImportAdapter` is registered for
    this `dataset_type`, but does not override `plan_dry_run`/`execute`
    (§16/§17). Detected before admission (the adapter's method identity is
    compared against the base class's default, never by calling it and
    catching the resulting `NotImplementedError`), so a not-implemented
    adapter never enters `*_RUNNING` in the first place."""

    code = "IMPORT_ADAPTER_NOT_IMPLEMENTED"
    status_code = 501


class ImportExecutionFailedError(DomainError):
    """Roadmap PR19A3 (design §17, §21 endpoint #11, §23) — `execute`'s
    own runtime failure was cleanly recorded via a fenced `TX2` (§9.4.2
    step 8), the one phase where a completed-but-failed attempt is itself
    the HTTP error (`500`), unlike validate/dry-run's `200`. Never raised
    for a fencing loss (`409 IMPORT_RECOVERY_REQUIRED`) or a `TX2`
    infrastructure failure (the generic `500 INTERNAL_ERROR` envelope,
    §9.4.2 step 7) — only for the common case where `TX2` itself commits a
    genuine execution failure."""

    code = "IMPORT_EXECUTION_FAILED"
    status_code = 500


class ImportDryRunPlanNotFoundError(DomainError):
    """Roadmap PR20D (docs/archive/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md
    §14.6, §21) — no plan matches the requested lookup: either the session
    has never had a successful dry-run (`GET .../dry-run-plan`, no
    `active` plan exists), or the path `{plan_id}` does not reference a
    plan belonging to this session at all (`POST .../confirm`, ownership
    check). Never leaks a plan id belonging to a different session."""

    code = "IMPORT_DRY_RUN_PLAN_NOT_FOUND"
    status_code = 404


class ImportDryRunPlanStaleError(DomainError):
    """Roadmap PR20D (design §14.4a) — `POST .../dry-run-plan/{id}/confirm`
    matched zero rows: the plan is no longer `active` (superseded by a
    newer dry-run, or already `consumed`/`failed`), or the owning session
    has moved out of `dry_run_completed` (e.g. `cancelled`). The operator
    must re-fetch `GET .../dry-run-plan` and review the current plan
    before confirming again -- never silently retried against the same
    stale `plan_id`."""

    code = "IMPORT_DRY_RUN_PLAN_STALE"
    status_code = 409


class ImportNoConfirmedPlanError(DomainError):
    """Roadmap PR20E (docs/archive/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md
    §14.4a) -- raised by `precheck_execute`, before `admit_phase_job`
    runs, so no session state changes -- the session has no `active`
    plan with `confirmed_at IS NOT NULL`, either because the operator
    never confirmed a plan or because their confirmed plan has since
    been superseded by a newer, not-yet-confirmed dry-run. The operator
    must confirm the current plan (`POST .../dry-run-plan/{plan_id}/confirm`)
    before retrying `POST .../execute`."""

    code = "IMPORT_NO_CONFIRMED_PLAN"
    status_code = 409


class LegacyMigrationAuthorityNotFoundError(DomainError):
    """Roadmap PR21E0. No `LegacyMigrationAuthority` matches the requested
    lookup (by id, or by checksum) -- never leaks whether a checksum has
    ever been *seen* by the system (e.g. rejected during validation for a
    different reason), only whether an approved authority row exists for
    it."""

    code = "LEGACY_MIGRATION_AUTHORITY_NOT_FOUND"
    status_code = 404


class LegacyMigrationAuthorityScopeConflictError(DomainError):
    """Roadmap PR21E0 (design §5/§10) -- `POST /legacy-migration-authorities`
    was called with a checksum that is already approved under a
    *different* `scope`. `approved_workbook_sha256` is unique at the
    database level (one checksum, one governance identity) -- reusing an
    already-approved checksum under a different scope would silently
    reinterpret an existing governance decision, never permitted. The
    caller must use the checksum's existing scope, or approve a
    genuinely different workbook."""

    code = "LEGACY_MIGRATION_AUTHORITY_SCOPE_CONFLICT"
    status_code = 409


class ReconciliationRunNotFoundError(DomainError):
    """Roadmap PR22C (docs/archive/design/PR22_LEGACY_DATA_RECONCILIATION_PLAN.md
    §11/§17.2) -- no `LegacyReconciliationRun` matches the requested id."""

    code = "RECONCILIATION_RUN_NOT_FOUND"
    status_code = 404


class ReconciliationRunNotPendingError(DomainError):
    """Roadmap PR22C -- `execute_reconciliation_run` was called for a run
    whose `status` is not `pending` (already `running`, `completed`, or
    `failed`). A completed/failed run is never re-executed (§27) -- the
    caller must create a new run instead."""

    code = "RECONCILIATION_RUN_NOT_PENDING"
    status_code = 409


class ReconciliationRunVersionConflictError(DomainError):
    """Roadmap PR22C (§8) -- the CAS claim (`WHERE id=:id AND
    status='pending' AND version=:expected_version`) matched zero rows:
    either a concurrent caller already claimed this run, or the caller's
    `expected_version` is stale. Exactly one concurrent claimant may ever
    win; every other claimant receives this error, never a duplicate
    execution."""

    code = "RECONCILIATION_RUN_VERSION_CONFLICT"
    status_code = 409


class UnsupportedReconciliationRuleVersionError(DomainError):
    """Roadmap PR22C (§4/§36) -- `run.rule_version` does not match the
    engine's own `PR22_RECONCILIATION_RULE_VERSION`. A run is bound to
    the rule version it was created for and never silently executed
    under a different engine version, and `run.rule_version` is never
    changed automatically -- fail closed instead."""

    code = "UNSUPPORTED_RECONCILIATION_RULE_VERSION"
    status_code = 422


class ReconciliationCoverageMismatchError(DomainError):
    """Roadmap PR22C (§38) -- the run's own copied
    `legacy_coverage_start`/`legacy_coverage_end`/`live_system_start`
    values do not exactly match its bound `LegacyMigrationAuthorityCoverage`
    artifact's current values, or `run.coverage_id` does not reference an
    existing coverage row at all. Never "repaired" -- the run is rejected
    and left untouched; there is no `MIN`/`MAX`-derived fallback."""

    code = "RECONCILIATION_COVERAGE_MISMATCH"
    status_code = 409


class ReconciliationAnalysisFailedError(DomainError):
    """Roadmap PR22C (§7/§26) -- the analysis transaction (projection +
    rule evaluation + finding persistence + completion) failed after the
    run was claimed. The run is transitioned `running -> failed` (fenced
    against a concurrent claimant, §7) in a separate transaction; no
    partial finding set is ever left visible for this run."""

    code = "RECONCILIATION_ANALYSIS_FAILED"
    status_code = 500


class ReconciliationFindingNotFoundError(DomainError):
    """Roadmap PR22D -- no `LegacyReconciliationFinding` row matches the
    given id. Used both for a standalone `GET .../legacy-reconciliation-
    findings/{finding_id}` lookup and for the disposition-mutation path's
    own existence check -- never distinguishes "never existed" from
    "exists under a different run" when a caller reaches a finding via a
    nested route, mirroring this repository's existing information-
    boundary discipline (see `app.crud.import_dry_run_plan.confirm_plan`'s
    collapsed missing/foreign-session handling)."""

    code = "RECONCILIATION_FINDING_NOT_FOUND"
    status_code = 404


class ReconciliationFindingVersionConflictError(DomainError):
    """Roadmap PR22D -- a disposition mutation's `expected_version` no
    longer matches the finding's current `version`. A concurrent
    Administrator already disposed (or re-disposed) this finding; the
    caller must re-fetch (`GET .../legacy-reconciliation-findings/
    {finding_id}`) and retry with the fresh version -- never blind-retry
    the same stale value."""

    code = "RECONCILIATION_FINDING_VERSION_CONFLICT"
    status_code = 409


class ReconciliationFindingRunNotCompletedError(DomainError):
    """Roadmap PR22D -- disposition mutation is only permitted while the
    finding's owning run has `status = 'completed'`. A `pending`/
    `running`/`failed` run has no stable, reviewable evidence yet (a
    `failed` run's partial state was never persisted at all, per PR22C
    §26's all-or-nothing guarantee) -- reviewing against it would mean
    reviewing evidence that may not exist yet or may still change under
    the reviewer."""

    code = "RECONCILIATION_FINDING_RUN_NOT_COMPLETED"
    status_code = 409


class ReconciliationFindingSignedOffError(DomainError):
    """Roadmap PR22D (§14-16 of the task) -- the finding's owning run
    already has a persisted `LegacyReconciliationSignOff` row. Once a run
    is signed off, every one of its findings' dispositions becomes
    permanently immutable. This is checked under the same
    `LegacyReconciliationRun` row lock (`SELECT ... FOR UPDATE`) acquired
    at the start of the disposition-mutation transaction, so a concurrent
    future PR22E sign-off creation can never race past an in-flight
    disposition mutation (or vice versa) -- see
    `app.crud.legacy_reconciliation.update_finding_disposition`'s own
    docstring for the full lock-order contract PR22E must also follow."""

    code = "RECONCILIATION_FINDING_SIGNED_OFF"
    status_code = 409


class ReconciliationSignOffNotFoundError(DomainError):
    """Roadmap PR22E -- `GET /legacy-reconciliation-runs/{run_id}/sign-off`
    was called for a run that has no persisted `LegacyReconciliationSignOff`
    row. Distinct from `ReconciliationRunNotFoundError`: the run itself may
    exist and simply not be signed off yet."""

    code = "RECONCILIATION_SIGNOFF_NOT_FOUND"
    status_code = 404


class ReconciliationSignOffAlreadyExistsError(DomainError):
    """Roadmap PR22E (§14 of the task) -- `POST .../sign-off` was called
    for a run that already has a persisted `LegacyReconciliationSignOff`
    row (`UNIQUE(run_id)`). A sign-off is never created twice, never
    modified, and this second POST creates no new row -- the caller must
    `GET .../sign-off` to read the existing, immutable attestation.
    Checked under the same `LegacyReconciliationRun` row lock the
    sign-off-creation transaction acquires first, so two concurrent POSTs
    can never both observe "no existing sign-off" and race an INSERT --
    whichever acquires the lock first commits its sign-off (or fails on
    an earlier precondition) before the second's own existence check
    runs. `UNIQUE(run_id)` at the schema level remains defense-in-depth
    only, translated to this same structured error rather than a raw
    `IntegrityError`."""

    code = "RECONCILIATION_SIGNOFF_ALREADY_EXISTS"
    status_code = 409


class ReconciliationSignOffRunNotCompletedError(DomainError):
    """Roadmap PR22E (§17 of the task, OD-PR22-6/§20 precondition 1 of the
    design) -- `POST .../sign-off` was called while the run's `status` is
    not `completed` (still `pending`/`running`, or terminally `failed`).
    Only a closed, immutable run/snapshot may be signed off."""

    code = "RECONCILIATION_SIGNOFF_RUN_NOT_COMPLETED"
    status_code = 409


class ReconciliationSignOffVersionConflictError(DomainError):
    """Roadmap PR22E (§18 of the task, §20 precondition 8 of the design)
    -- the caller's `expected_version` no longer matches the run's
    current `version`, checked under the run's own `SELECT ... FOR
    UPDATE` lock. `LegacyReconciliationRun.version` is bumped only by
    run-lifecycle transitions (never by an individual finding's
    disposition change, per the design's own §22 concurrency rationale),
    so this specifically detects a stale read of the run itself, not a
    stale finding-disposition read (see
    `ReconciliationSignOffFindingsIncompleteError`/
    `ReconciliationSignOffRequiresCorrectionError` for that)."""

    code = "RECONCILIATION_SIGNOFF_VERSION_CONFLICT"
    status_code = 409


class ReconciliationSignOffFindingsIncompleteError(DomainError):
    """Roadmap PR22E (§15 of the task, §20 precondition 5 of the design)
    -- at least one of the run's findings still has `disposition IS
    NULL`, checked via `COUNT(...) == 0` in the same transaction as the
    sign-off INSERT (under the run's own lock, so a concurrent
    disposition change landing between the caller's last read and this
    check is still caught). Never exposes individual finding contents --
    only the fact that review is incomplete."""

    code = "RECONCILIATION_SIGNOFF_FINDINGS_INCOMPLETE"
    status_code = 409


class ReconciliationSignOffRequiresCorrectionError(DomainError):
    """Roadmap PR22E (§16 of the task, OD-PR22-6/§20 precondition 6 of the
    design) -- at least one of the run's findings is dispositioned
    `requires_correction`, checked independently of (and in addition to)
    `ReconciliationSignOffFindingsIncompleteError`'s null-disposition
    check -- satisfying one check never substitutes for the other.
    `accepted_unresolved`, `confirmed_valid`, and `confirmed_duplicate`
    never block sign-off; `requires_correction` always does, with no
    exception. A separate, explicit correction workflow (not this PR) is
    required before a run in this state can be signed off."""

    code = "RECONCILIATION_SIGNOFF_REQUIRES_CORRECTION"
    status_code = 409


class ReconciliationSignOffEvidenceInconsistentError(DomainError):
    """Roadmap PR22E (§21/§44 of the task) -- the run's own persisted
    `summary_total_findings` does not match the actual count of
    `LegacyReconciliationFinding` rows for this run, both counted fresh
    from the database inside the same transaction as the sign-off INSERT
    (under the run's own lock). Sign-off never proceeds against evidence
    it cannot reconcile against itself -- fails closed rather than
    normalizing or trusting `summary_total_findings` alone."""

    code = "RECONCILIATION_SIGNOFF_EVIDENCE_INCONSISTENT"
    status_code = 409


class CutoverReadinessRunNotFoundError(DomainError):
    """Roadmap PR23B (docs/archive/design/PR23_CUTOVER_READINESS_PLAN.md §15/§26)
    -- no `CutoverReadinessRun` matches the requested id."""

    code = "CUTOVER_READINESS_RUN_NOT_FOUND"
    status_code = 404


class CutoverReadinessRunNotMutableError(DomainError):
    """Roadmap PR23B -- `complete_readiness_run` was called for a run
    whose `status` is not `pending`/`running` (already `completed` or
    `failed`). A completed run's evidence snapshot is permanently
    immutable (§6/§27 of the task) -- the caller must create a new run
    (`supersedes_run_id`) instead of attempting to complete this one
    again."""

    code = "CUTOVER_READINESS_RUN_NOT_MUTABLE"
    status_code = 409


class CutoverReadinessRunVersionConflictError(DomainError):
    """Roadmap PR23B -- the CAS claim
    (`WHERE id=:id AND version=:expected_version`) on
    `complete_readiness_run` matched zero rows: either a concurrent
    caller already completed (or otherwise mutated) this run, or the
    caller's `expected_version` is stale. The caller must re-fetch the
    run and retry with its current version."""

    code = "CUTOVER_READINESS_RUN_VERSION_CONFLICT"
    status_code = 409


class CutoverReadinessEvidenceInvalidError(DomainError):
    """Roadmap PR23B (§26/§30 of the task) -- one of the evidence
    references supplied to `complete_readiness_run` fails validation:
    the referenced `ImportSource`/`LegacyMigrationAuthority`/
    `LegacyMigrationAuthorityCoverage`/`LegacyReconciliationRun`/
    `LegacyReconciliationSignOff`/`User`/`Ward` row does not exist, the
    supplied sign-off does not belong to the supplied reconciliation
    run, `cutover_instant` is earlier than the bound coverage artifact's
    own `live_system_start` (design §9: "cutover_instant must never be
    earlier than the signed-off run's live_system_start"), or the
    supplied evidence references do not form one internally consistent
    provenance chain -- **PR23B Fix Round 1**: the bound coverage's own
    `migration_authority_id` must equal the supplied
    `legacy_migration_authority_id`, and the bound reconciliation run's
    own `coverage_id` must equal the supplied `legacy_coverage_id` (in
    addition to the pre-existing sign-off/run pairing check) -- an
    immutable snapshot must never mix evidence drawn from two unrelated
    provenance chains (Authority A + Coverage B, or Coverage A +
    ReconciliationRun B) even when every individual id independently
    resolves to a real row. **PR23C Fix Round 1**: also raised when
    `equipment_master_import_source_id` references an `ImportSource`
    whose owning `ImportSession.dataset_type` is not the Equipment
    Master dataset type -- a field name is not type safety; a completed
    source/session for a *different* dataset (e.g.
    `legacy_transaction_history`) must never be accepted as Equipment
    Master evidence. Reference integrity is never trusted from client
    input alone -- every reference and every cross-reference is
    validated fresh, inside the same transaction as the completion
    `UPDATE`, before any row is written."""

    code = "CUTOVER_READINESS_EVIDENCE_INVALID"
    status_code = 422


class CutoverReadinessDatabaseMigrationHeadUnavailableError(DomainError):
    """Roadmap PR23B Fix Round 1 -- `create_readiness_run` could not
    establish the database's own current Alembic revision by querying
    `alembic_version` (the table/row does not exist, or more than one
    row exists). `database_migration_head` is evidence that must prove
    the actual schema state at capture time; it is never accepted from
    client/API-caller input (see `app.crud.cutover_readiness`'s own
    `get_current_database_migration_head`). Reused by Roadmap PR23C's
    Gate A freshness re-check for the identical reason. `503` (not a
    `4xx`) because the request itself was well-formed -- this is a
    transient/environment condition (mirrors `PdfRenderTimeoutError`/
    `XlsxRenderTimeoutError`'s own "well-formed request, resource
    condition" rationale), never a client input problem. No readiness
    run is created (PR23B), and no gate evaluation is returned (PR23C),
    when this is raised."""

    code = "CUTOVER_READINESS_DATABASE_MIGRATION_HEAD_UNAVAILABLE"
    status_code = 503


class CutoverReadinessGateEvaluationRequiresCompletedRunError(DomainError):
    """Roadmap PR23C -- `GET .../gate-evaluation` was called for a
    `CutoverReadinessRun` whose `status` is not `completed`. Gates A-F
    are evaluated against a run's persisted evidence snapshot (PR23B);
    a `pending`/`running`/`failed` run has no such snapshot (every
    evidence-reference column is still `NULL`), so gate evaluation is
    meaningless until the run reaches `completed`. Never silently
    evaluated against a partial/absent snapshot."""

    code = "CUTOVER_READINESS_GATE_EVALUATION_REQUIRES_COMPLETED_RUN"
    status_code = 422


class CutoverDecisionRequiresCompletedRunError(DomainError):
    """Roadmap PR23D -- `POST .../decision` was called for a
    `CutoverReadinessRun` whose `status` is not `completed`. Mirrors
    `CutoverReadinessGateEvaluationRequiresCompletedRunError`'s identical
    rationale: a Go/No-Go decision is meaningless against a run with no
    captured evidence snapshot."""

    code = "CUTOVER_DECISION_REQUIRES_COMPLETED_RUN"
    status_code = 422


class CutoverDecisionRunSupersededError(DomainError):
    """Roadmap PR23D (design §16) -- `POST .../decision` was called for
    a `CutoverReadinessRun` that has since been superseded by a newer
    run (some other `CutoverReadinessRun.supersedes_run_id` points back
    at this one). A final Gate G decision is only ever recorded against
    the current, non-superseded readiness run -- never a stale snapshot
    carried forward. The caller must record the decision against the
    current governing run instead."""

    code = "CUTOVER_DECISION_RUN_SUPERSEDED"
    status_code = 409


class CutoverDecisionStaleVersionError(DomainError):
    """Roadmap PR23D -- the caller's `expected_version` no longer
    matches the `CutoverReadinessRun`'s current `version`, checked under
    the run's own `SELECT ... FOR UPDATE` lock. Mirrors
    `CutoverReadinessRunVersionConflictError`'s identical rationale. The
    caller must re-fetch the run and retry with its current version."""

    code = "CUTOVER_DECISION_STALE_VERSION"
    status_code = 409


class CutoverDecisionAlreadyExistsError(DomainError):
    """Roadmap PR23D -- `POST .../decision` was called for a run that
    already has a persisted `CutoverGoNoGoDecision` row (`UNIQUE
    (cutover_readiness_run_id)`). A decision is never created twice or
    modified -- the caller must `GET .../decision` to read the existing,
    immutable decision. Checked under the same `CutoverReadinessRun` row
    lock the decision-creation transaction acquires first, so two
    concurrent POSTs can never both observe "no existing decision" and
    race an INSERT -- whichever acquires the lock first commits (or
    fails on an earlier precondition) before the second's own existence
    check runs. `UNIQUE(cutover_readiness_run_id)` at the schema level
    remains defense-in-depth only, translated to this same structured
    error rather than a raw `IntegrityError` (mirrors
    `ReconciliationSignOffAlreadyExistsError`'s identical pattern)."""

    code = "CUTOVER_DECISION_ALREADY_EXISTS"
    status_code = 409


class CutoverDecisionBlockedByReadinessError(DomainError):
    """Roadmap PR23D (design §12/§13) -- a `GO` decision was attempted
    while a fresh re-evaluation of Gates A-F (`app.services.
    cutover_readiness_gates.evaluate_gates`, re-run immediately before
    recording the decision, never trusted from an earlier `GET
    .../gate-evaluation` response) still returns at least one BLOCKER
    item. Cutover Go is deterministically impossible while any mandatory
    gate fails (§13) -- there is no subjective override. `NO_GO` is
    never blocked by this check (§13: recording that cutover does not
    proceed requires no readiness justification)."""

    code = "CUTOVER_DECISION_BLOCKED_BY_READINESS"
    status_code = 422


class CutoverDecisionWarningsNotAcknowledgedError(DomainError):
    """Roadmap PR23D (design §13) -- a `GO` decision was attempted
    without acknowledging every currently-live WARNING item code from a
    fresh Gate A-F re-evaluation. `acknowledged_warning_codes` in the
    request is compared against the live warning-code set computed at
    decision time, never against an earlier/stale evaluation -- a code
    for a warning that has since disappeared does not count toward
    acknowledging a different, currently-live warning. Only raised for
    `GO`; `NO_GO` never requires warning acknowledgement."""

    code = "CUTOVER_DECISION_WARNINGS_NOT_ACKNOWLEDGED"
    status_code = 422


class CutoverDecisionNotFoundError(DomainError):
    """Roadmap PR23D -- `GET .../decision` was called for a
    `CutoverReadinessRun` that has no persisted `CutoverGoNoGoDecision`
    row yet. Distinct from `CutoverReadinessRunNotFoundError`: the run
    itself may exist and simply not have a final decision recorded."""

    code = "CUTOVER_DECISION_NOT_FOUND"
    status_code = 404


class ExportCursorAheadError(DomainError):
    """Roadmap PR25B: the export consumer presented a cursor beyond the
    newest event this database holds. That can only mean the database was
    restored from an older backup (or the cursor belongs to another
    deployment); silently returning an empty page would make the consumer
    miss every event recorded after the restore, so it is refused."""

    code = "EXPORT_CURSOR_AHEAD"
    status_code = 409


class SyncOpNotResolvableError(DomainError):
    """Roadmap PR25E slice B4 -- the review item is not (or no longer) open
    for resolution: it was already applied/resolved/rejected, is a ``pending``
    op still inside its 48 h dependency window, or another resolver won the
    race."""

    code = "SYNC_OP_NOT_RESOLVABLE"
    status_code = 409


class SyncReviewAdminOnlyError(DomainError):
    """Roadmap PR25E slice B4 -- the item belongs to the administrator-only
    class (``FORBIDDEN``: user permissions, design section 9.6)."""

    code = "SYNC_REVIEW_ADMIN_ONLY"
    status_code = 403


class SyncApplyFailedError(DomainError):
    """Roadmap PR25E slice B4 -- Apply now was attempted through the normal
    service and the lifecycle precondition no longer holds. Nothing was
    applied; the item stays in review with the updated reason."""

    code = "SYNC_APPLY_FAILED"
    status_code = 409


class ClientTooOldError(DomainError):
    """Roadmap PR25E slice S6 (design 13.3): the sync envelope version is
    older than the server still understands. Whole-request 426; the client
    keeps its queue untouched and asks the operator to reload the app."""

    code = "CLIENT_TOO_OLD"
    status_code = 426


class EnvelopeVersionUnsupportedError(DomainError):
    """Roadmap PR25E slice S6: the sync envelope version is newer than this
    server understands (e.g. a new frontend reached an old backend; deploy
    order is backend first). Whole-request 400; nothing is written."""

    code = "ENVELOPE_VERSION_UNSUPPORTED"
    status_code = 400


# ---- Owner Governance 2026-11-27 (D28): audited corrections ---------------


class CorrectionNotPermittedError(DomainError):
    """The caller may not correct this entry: Read Only, or Equipment Pool
    staff acting on someone else's entry or after the shift of the event."""

    code = "CORRECTION_NOT_PERMITTED"
    status_code = 403


class CorrectionNotLatestError(DomainError):
    """Only the device's latest non-voided transaction can be corrected."""

    code = "CORRECTION_NOT_LATEST"
    status_code = 409


class CorrectionStateChangedError(DomainError):
    """The device's current state is no longer the state the event produced
    (for example an administrator moved it to maintenance afterwards).
    Nothing changed; an administrator must resolve it first."""

    code = "CORRECTION_STATE_CHANGED"
    status_code = 409


class CorrectionConflictError(DomainError):
    """A concurrent request changed the transaction first; nothing changed."""

    code = "CORRECTION_CONFLICT"
    status_code = 409


class UndoWindowExpiredError(DomainError):
    """Undo is only possible within 2 minutes of saving a dispatch or 30
    seconds of saving a receipt; use a void with a reason instead."""

    code = "UNDO_WINDOW_EXPIRED"
    status_code = 409


class SwitchActionNotAvailableError(DomainError):
    """The requested dispatch<->receipt switch cannot be applied (e.g. a
    dispatch that closed no earlier transaction cannot become a receipt)."""

    code = "SWITCH_ACTION_NOT_AVAILABLE"
    status_code = 409


class UpdateControlUnavailableError(DomainError):
    """D45: the folder shared with the host update agent is missing/unwritable."""

    code = "UPDATE_CONTROL_UNAVAILABLE"
    status_code = 503
