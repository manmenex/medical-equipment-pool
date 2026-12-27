from datetime import date, datetime
from typing import Literal, Annotated, ClassVar
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, Field, field_validator, model_validator

from app.core.reporting_time import Shift
from app.models.equipment import EquipmentStatus
from app.models.transaction import DispatchType, ReceiptOutcome, RoutineRound
from app.schemas.checklist import Checks, ContactName, CuffCounts
from app.schemas.common import UUIDStr
from app.schemas.hn import HN_FIELD, HnInput

# Roadmap PR9A: bounded, consistent with other free-text metadata fields in
# this schema module's neighborhood (e.g. EquipmentBase.equipment_name at
# 255) -- long enough for a genuine correction note, short enough to keep
# audit_logs.after_data (JSON/JSONB) from accepting unbounded input. No
# existing "reason"/"note" field in this codebase is currently length-bound
# at the schema layer (EquipmentStatusChange.reason, BorrowRequest.notes,
# ReturnRequest.notes are all unconstrained optional strings) -- this is the
# first, chosen deliberately per this task's explicit requirement rather
# than left open-ended, since a mandatory reason is exactly the kind of
# field an operator could paste unbounded text into.
WARD_CORRECTION_REASON_MAX_LENGTH = 500
# Governance D41: reason a device is received as defective / marked defective.
DEFECT_REASON_MAX_LENGTH = 500


def clean_defect_reason(value):
    """Trim; empty -> None. Length is enforced by the field constraint."""
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


DefectReason = Annotated[
    Annotated[str, Field(max_length=DEFECT_REASON_MAX_LENGTH)] | None, BeforeValidator(clean_defect_reason)
]
CORRECTION_REASON_MAX_LENGTH = 500


class BorrowRequest(BaseModel):
    """Roadmap PR7b (docs/audits/04-consolidated-implementation-plan.md
    Part D PR7 entry; confirmed acceptance criteria in
    docs/archive/audits/03-hospital-equipment-pool-workflow-audit.md §12):
    ``borrower_name``, ``due_at``, and ``quantity`` are deliberately absent
    -- no longer accepted or required (they were removed from the active
    dispatch write path; existing historical database values for all
    three are preserved and remain readable elsewhere, e.g.
    ``TransactionOut.borrower_name``/``quantity`` and
    ``app.services.report_service``'s export, which reads ``due_at``
    directly from the ORM row). ``ward_id`` and ``dispatch_type`` are now
    required for every new dispatch (same confirmed acceptance criteria);
    ``routine_round`` is required exactly when ``dispatch_type ==
    DispatchType.ROUTINE_ROUND`` and forbidden otherwise -- see the
    model_validator below.
    """

    # Equipment is always selected by internal UUID (See ADR-002) -- a QR
    # scan or BCM Code search resolves to one client-side, before this
    # request is made (See ADR-003, ADR-004). This endpoint does not
    # accept a raw QR/identifier value itself.
    equipment_id: str
    ward_id: str = Field(min_length=1)
    # Roadmap PR26 (BUSINESS_RULES 7b, 2026-11-25 D2 amendment): both are now
    # optional; new dispatches omit them (stored NULL). Still accepted and
    # validated for backward compatibility with queued offline operations.
    dispatch_type: DispatchType | None = None
    routine_round: RoutineRound | None = None
    department_id: str | None = None
    phone_number: str | None = None
    pickup_location_id: str | None = None
    dropoff_location_id: str | None = None
    notes: str | None = None
    # Roadmap PR31 (D8): operator confirmation of a status warning (equipment
    # already dispatched, or marked defective). Without it the dispatch is
    # rejected with 409 DISPATCH_STATUS_WARNING and a details object; with it
    # the dispatch proceeds and is audited. Never lets a decommissioned item
    # through. Offline sync operations carry it inside the same body.
    acknowledge_status_warning: bool = False
    # Roadmap PR31 review: ties the acknowledgement to the open transaction
    # the operator was shown (dispatch-check / DISPATCH_STATUS_WARNING
    # details.open_transaction_id). If given and it is not the equipment's
    # current open transaction the dispatch is refused 409
    # DISPATCH_WARNING_STALE.
    expected_open_transaction_id: str | None = None
    # Roadmap PR27/PR28 (D7, D4/D10, D3 review gap). `ward_contact_name` is
    # stored as `dispatch_contact_name`; `dispatch_checks` must match the
    # equipment's checklist kind (omitted = NULL, not recorded);
    # `expected_status` is the equipment status the operator was shown -- if
    # the equipment's status differs now, the dispatch is refused 409
    # DISPATCH_WARNING_STALE (a warning confirmation must not apply to
    # equipment whose status changed meanwhile).
    ward_contact_name: ContactName = None
    dispatch_checks: Checks | None = None
    expected_status: EquipmentStatus | None = None
    # Roadmap PR29 (D1): optional patient HN for this equipment. Write-only:
    # encrypted by the dispatch service, excluded from model_dump()/repr (so it
    # is never hashed/stored in the sync ledger payload) and never returned.
    hn: HnInput = HN_FIELD

    # Codex PR20 review round 1, MAJOR 1: the default Pydantic/FastAPI
    # behavior used elsewhere in this codebase (silently ignore unrecognized
    # fields) let a caller still send borrower_name/due_at/quantity with no
    # error at all, which is not "removed from the contract" -- it's
    # silently accepted and discarded. BorrowRequest (only -- not a global
    # BaseModel change) now rejects any field it does not declare with a
    # 422, exactly like a missing required field, so all three genuinely
    # cannot be supplied.
    model_config = {"extra": "forbid"}

    @model_validator(mode="after")
    def _validate_routine_round(self) -> "BorrowRequest":
        # Confirmed acceptance criteria (docs/audits/04-consolidated-
        # implementation-plan.md §12 "Routine Dispatch"/"On-Demand
        # Dispatch"): a routine-round dispatch without a round is
        # rejected; an on-demand dispatch never carries a round value.
        if self.dispatch_type == DispatchType.ROUTINE_ROUND and self.routine_round is None:
            raise ValueError("routine_round is required when dispatch_type is 'routine_round'")
        if self.dispatch_type == DispatchType.ON_DEMAND and self.routine_round is not None:
            raise ValueError("routine_round must not be supplied when dispatch_type is 'on_demand'")
        if self.dispatch_type is None and self.routine_round is not None:
            raise ValueError("routine_round requires dispatch_type 'routine_round'")
        return self


class ReturnRequest(BaseModel):
    """Roadmap PR8B (knowledge/adr/ADR-006-receipt-outcome-contract.md):
    the frozen, canonical receipt contract. ``receipt_outcome`` replaces
    the pre-PR8B four-value ``condition`` string entirely -- no
    compatibility alias is kept, since no external client is known to
    depend on the old field name (see the ADR's "Alternatives considered").
    A caller still sending ``condition`` gets a hard 422 (``extra:
    "forbid"``, the same BorrowRequest technique Roadmap PR7b's Codex
    review established), never a silently-ignored field. Backend alone
    maps this value to an `EquipmentStatus` (see
    app.services.borrow_service.RECEIPT_OUTCOME_TO_STATUS) -- the frontend
    must never submit a lifecycle state (`AVAILABLE_AT_POOL`/
    `UNAVAILABLE_DEFECTIVE`) directly.
    """

    receipt_outcome: ReceiptOutcome
    notes: str | None = None
    # D41: required for a defective receipt on the live API; the offline replay
    # body (SyncReceiptBody) relaxes this so older queued receipts still apply.
    defect_reason: DefectReason = None
    # Roadmap PR27/PR28 (D7, D4/D10, D11). `ward_contact_name` is stored as
    # `receipt_contact_name`. `receipt_checks` must match the transaction's
    # checklist kind (omitted = NULL). `cuffs_returned` (Cryo-Cuff only) is
    # the per-type count handed back with the device; when omitted, a
    # cryo_cuff `receipt_checks.cuffs` is used; neither = device-only
    # receipt. Never more than outstanding.
    ward_contact_name: ContactName = None
    receipt_checks: Checks | None = None
    cuffs_returned: CuffCounts | None = None
    # D37: the ward the device is returned from (optional). Stored as
    # ``receipt_ward_id``; not a transfer, the dispatch ward is unchanged.
    ward_id: UUID | None = None

    model_config = {"extra": "forbid"}

    _defect_reason_required: ClassVar[bool] = True

    @model_validator(mode="after")
    def _check_defect_reason(self) -> "ReturnRequest":
        if self._defect_reason_required and self.receipt_outcome == ReceiptOutcome.DEFECTIVE and not self.defect_reason:
            raise ValueError("defect_reason is required when receipt_outcome is 'defective'")
        return self


class WardCorrectionRequest(BaseModel):
    """Roadmap PR9A (docs/archive/audits/03-hospital-equipment-pool-workflow-audit.md
    §7 "Ward Recording Rules": "Add a narrow, role-gated ... fully-audited
    'Correct Destination Ward' action -- distinct from any general edit
    capability, writing a clear before/after audit entry every time it's
    used"; §10's permission matrix requires "(with mandatory audit note)").
    Exactly two fields, matching that scope precisely -- this is not a
    generic transaction PATCH (see docs/DECISION_LOG.md "Roadmap PR9A"):

    - ``ward_id``: the corrected destination ward. A native ``UUID`` field
      (not ``str``) so an invalid identifier fails Pydantic's own
      validation with a standard 422 -- no bespoke parsing/normalization of
      a malformed value is performed anywhere in this request's handling.
    - ``reason``: the mandatory correction note the audit trail requires.
      Trimmed before length/blank validation (a value that is only
      whitespace must be rejected the same as an empty one, not accepted
      because it has nonzero raw length), bounded at
      ``WARD_CORRECTION_REASON_MAX_LENGTH``.

    ``extra: "forbid"`` (the same BorrowRequest/ReturnRequest technique
    Roadmap PR7b/PR8B established) -- a caller sending any other field gets
    a hard 422, never a silently-ignored one.
    """

    ward_id: UUID
    reason: str = Field(min_length=1, max_length=WARD_CORRECTION_REASON_MAX_LENGTH)

    model_config = {"extra": "forbid"}

    @field_validator("reason", mode="before")
    @classmethod
    def _trim_reason(cls, value: object) -> object:
        # mode="before" runs ahead of Field's min_length/max_length checks,
        # so a whitespace-only submission (e.g. "   ") is trimmed down to ""
        # first and then correctly rejected by min_length=1 -- never
        # accepted just because its raw, untrimmed length was nonzero.
        if isinstance(value, str):
            return value.strip()
        return value


class CorrectionReasonMixin(BaseModel):
    """D28: every correction except undo carries a mandatory reason (trimmed
    before the length check, like WardCorrectionRequest)."""

    reason: str = Field(min_length=1, max_length=CORRECTION_REASON_MAX_LENGTH)

    @field_validator("reason", mode="before")
    @classmethod
    def _trim_reason(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class VoidRequest(CorrectionReasonMixin):
    # The event the user saw. A receipt and its dispatch share one transaction id, so after
    # a receipt is voided a repeated request would hit the dispatch: refused (409) instead.
    event: Literal["dispatch", "receipt"] | None = None

    model_config = {"extra": "forbid"}


class EditChecksRequest(CorrectionReasonMixin):
    """D28 edit-checks correction: the corrected checklist of this transaction's
    own event (dispatch checks for a dispatch, receipt checks for a receipt)."""

    # The event being edited; refused (409) unless it is the transaction's latest.
    event: Literal["dispatch", "receipt"]
    checks: Checks

    model_config = {"extra": "forbid"}


class ChangeDeviceRequest(CorrectionReasonMixin):
    # See VoidRequest.event.
    event: Literal["dispatch", "receipt"] | None = None
    equipment_id: UUID
    # Same meaning as on a dispatch: confirms the D8 warning when the correct
    # device is already out or marked defective.
    acknowledge_status_warning: bool = False

    model_config = {"extra": "forbid"}


class SwitchActionRequest(CorrectionReasonMixin):
    # See VoidRequest.event.
    event: Literal["dispatch", "receipt"] | None = None
    # dispatch -> receipt: the receipt outcome (default usable).
    outcome: ReceiptOutcome = ReceiptOutcome.USABLE
    # D41: required when the outcome is defective.
    defect_reason: DefectReason = None
    # receipt -> dispatch: the ward to dispatch to (required for that switch).
    ward_id: UUID | None = None

    model_config = {"extra": "forbid"}

    @model_validator(mode="after")
    def _check_defect_reason(self) -> "SwitchActionRequest":
        if self.outcome == ReceiptOutcome.DEFECTIVE and not self.defect_reason:
            raise ValueError("defect_reason is required when outcome is 'defective'")
        return self


class EquipmentSummary(BaseModel):
    id: UUIDStr
    asset_number: str | None
    equipment_name: str
    status: str
    # Roadmap PR33 (D14): demo/loan have no asset number; their serial number
    # is the bcm_code. equipment_source drives the DEMO/ยืม badge.
    bcm_code: str | None = None
    equipment_source: str = "pool"

    model_config = {"from_attributes": True}


class TransactionOut(BaseModel):
    id: UUIDStr
    transaction_no: str
    equipment: EquipmentSummary
    quantity: int
    borrowed_at: datetime
    # Roadmap PR7b: due_at is deliberately absent -- removed from the
    # active request/response contract entirely (ADR-005 decision 3 already
    # retired the due-date/overdue workflow). The column and every existing
    # value are unchanged in the database; historical due_at remains
    # queryable/exportable via app.services.report_service, which reads it
    # directly from the ORM row, not through this response schema.
    returned_at: datetime | None
    # Nullable going forward (Roadmap PR7b) -- a dispatch created before
    # this change always has a value; one created after it never does.
    # Preserved and shown here as read-only history either way.
    borrower_name: str | None
    ward_id: UUIDStr | None
    dispatch_type: DispatchType | None
    routine_round: RoutineRound | None
    phone_number: str | None
    # Roadmap PR8B: renamed from condition_on_return to the frozen
    # receipt_outcome business term. Codex review round 1, finding 2:
    # since the request contract is strictly binary, the response field of
    # the same name must be strictly binary too -- `ReceiptOutcome | None`,
    # never one of the pre-PR8B legacy strings. `None` both for a
    # transaction not yet received and for one received before this
    # contract existed (BorrowTransaction.receipt_outcome's docstring).
    receipt_outcome: ReceiptOutcome | None
    # A pre-PR8B legacy value (`available`/`pm`/`calibration`/`repair`),
    # preserved verbatim and read-only, exactly as it was recorded --
    # never translated into the new domain. Always `None` for a
    # transaction received under the current contract, and always `None`
    # for one not yet received -- mutually exclusive with `receipt_outcome`
    # above (BorrowTransaction.legacy_condition_on_return's docstring).
    legacy_condition_on_return: str | None
    status: str
    notes: str | None
    # Roadmap PR31 (D8): see BorrowTransaction.close_reason /
    # .dispatched_while_defective. Read-only.
    close_reason: str | None = None
    dispatched_while_defective: bool = False
    # Roadmap PR27/PR28: ward-side contact names (D7) and accessory checklists
    # (D4/D10). All NULL for historical rows / when not recorded.
    dispatch_contact_name: str | None = None
    receipt_contact_name: str | None = None
    receipt_ward_id: UUIDStr | None = None
    defect_reason: str | None = None
    checklist_kind: str | None = None
    dispatch_checks: Checks | None = None
    receipt_checks: Checks | None = None
    # Roadmap PR29 (D1): whether a patient HN is recorded. The HN itself is
    # never part of any response except POST /transactions/{id}/reveal-hn.
    has_hn: bool = False
    # Owner Governance 2026-11-27 (D28): set only when status == "voided".
    voided_at: datetime | None = None
    void_reason: str | None = None
    corrected_by_transaction_id: UUIDStr | None = None
    # Roadmap PR16 Slice 2 (docs/archive/design/PR16_REPORTING_FOUNDATION_PLAN.md
    # §9) -- read-only, computed, never accepted as request input.
    # dispatch_* is always present (every transaction has a `borrowed_at`);
    # receipt_* is `None` until the transaction is received, mirroring
    # `receipt_outcome`'s existing None-until-received rule
    # (BorrowTransaction.dispatch_business_date/.../.receipt_shift's
    # docstrings).
    dispatch_business_date: date
    dispatch_shift: Shift
    receipt_business_date: date | None
    receipt_shift: Shift | None

    model_config = {"from_attributes": True}


class ReportTransactionOut(TransactionOut):
    """Roadmap PR17 Slice 2 (docs/archive/design/PR17_OPERATIONAL_REPORTS_PLAN.md
    §8, §10.1, §11 -- corrected per review finding PR17-H5). Report-only
    response DTO for `GET /reports/receive`/`GET /reports/issue`, never
    used by `GET /transactions`/`GET /transactions/{id}`. Extends
    `TransactionOut` unchanged (every field it has today is present here,
    inherited) and adds exactly two report-only, read-only fields, sourced
    from `BorrowTransaction.dispatch_operator_display_name`/
    `.receipt_operator_display_name` (`app/models/transaction.py`).

    `TransactionOut` itself is not modified by this class's existence --
    it declares no operator field and continues backing the two existing,
    general-purpose transaction endpoints exactly as before this slice.
    """

    dispatch_operator_display_name: str | None
    receipt_operator_display_name: str | None
    category_name: str | None = None


class CorrectionOut(BaseModel):
    """D28 response of void / undo / change-device / switch-action.

    ``transaction`` is the transaction the action was applied to (voided for a
    dispatch void; reopened for a receipt void). ``new_transaction`` is the
    transaction that recorded the corrected event (change device, switch
    action) and is ``None`` for undo and void."""

    transaction: TransactionOut
    new_transaction: TransactionOut | None = None


class JobMoveWardRequest(BaseModel):
    """Move a whole open dispatch job to another ward: the existing audited
    ward correction (D33) applied per open item, atomically. At most
    ``MAX_JOB_ITEMS`` transactions, all of which must still be open."""

    transaction_ids: list[UUID] = Field(min_length=1, max_length=50)
    ward_id: UUID
    reason: str = Field(min_length=1, max_length=WARD_CORRECTION_REASON_MAX_LENGTH)

    model_config = {"extra": "forbid"}

    @field_validator("reason", mode="before")
    @classmethod
    def _trim_reason(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class JobAddDeviceRequest(BaseModel):
    """Add one device to an existing open dispatch job (same ward as the
    reference transaction); an ordinary dispatch."""

    reference_transaction_id: UUID
    equipment_id: UUID
    checks: Checks | None = None
    hn: HnInput = HN_FIELD

    model_config = {"extra": "forbid"}
