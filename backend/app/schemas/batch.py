"""Roadmap PR27 (D3): ward-first batch dispatch / receipt contracts.

One submission = one ward + N equipment; every item is still its own
transaction processed by the ordinary dispatch/receipt services, so one failing
item never rolls back the others. Roadmap PR29 (D1): a dispatch item may carry
an optional write-only ``hn`` (encrypted at rest, never returned).
"""
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from app.models.equipment import EquipmentStatus
from app.models.transaction import ReceiptOutcome
from app.schemas.checklist import Checks, ContactName, CuffCounts
from app.schemas.hn import HN_FIELD, HnInput
from app.schemas.transaction import DefectReason

MAX_BATCH_ITEMS = 50


class DispatchBatchItem(BaseModel):
    equipment_id: UUID
    # Made by the client once per scanned item and kept across retries; becomes the
    # transaction id, so sending the same item again never records it twice.
    client_id: UUID | None = None
    checks: Checks | None = None
    acknowledge_status_warning: bool = False
    expected_open_transaction_id: str | None = None
    expected_status: EquipmentStatus | None = None
    hn: HnInput = HN_FIELD

    model_config = {"extra": "forbid"}


class DispatchBatchRequest(BaseModel):
    ward_id: UUID
    ward_contact_name: ContactName = None
    phone: str | None = Field(default=None, max_length=20)
    note: str | None = None
    items: list[DispatchBatchItem] = Field(min_length=1, max_length=MAX_BATCH_ITEMS)

    model_config = {"extra": "forbid"}

    @model_validator(mode="after")
    def _no_duplicate_equipment(self) -> "DispatchBatchRequest":
        ids = [i.equipment_id for i in self.items]
        if len(set(ids)) != len(ids):
            raise ValueError("the same equipment_id appears more than once in items")
        client_ids = [i.client_id for i in self.items if i.client_id is not None]
        if len(set(client_ids)) != len(client_ids):
            raise ValueError("the same client_id appears more than once in items")
        return self


class ReceiptBatchItem(BaseModel):
    # Exactly one of the two: an open transaction is addressed directly, or by
    # the equipment currently out on it.
    transaction_id: UUID | None = None
    equipment_id: UUID | None = None
    receipt_outcome: ReceiptOutcome
    # D41: required when this item is received as defective.
    defect_reason: DefectReason = None
    checks: Checks | None = None
    cuffs_returned: CuffCounts | None = None

    model_config = {"extra": "forbid"}

    @model_validator(mode="after")
    def _exactly_one_target(self) -> "ReceiptBatchItem":
        if (self.transaction_id is None) == (self.equipment_id is None):
            raise ValueError("provide exactly one of transaction_id or equipment_id")
        if self.receipt_outcome == ReceiptOutcome.DEFECTIVE and not self.defect_reason:
            raise ValueError("defect_reason is required when receipt_outcome is 'defective'")
        return self


class ReceiptBatchRequest(BaseModel):
    # Informational only (the ward the operator selected); receiving equipment
    # that was dispatched to another ward is accepted with no warning.
    ward_id: UUID | None = None
    ward_contact_name: ContactName = None
    note: str | None = None
    items: list[ReceiptBatchItem] = Field(min_length=1, max_length=MAX_BATCH_ITEMS)

    model_config = {"extra": "forbid"}

    @model_validator(mode="after")
    def _no_duplicate_targets(self) -> "ReceiptBatchRequest":
        tx_ids = [i.transaction_id for i in self.items if i.transaction_id is not None]
        eq_ids = [i.equipment_id for i in self.items if i.equipment_id is not None]
        if len(set(tx_ids)) != len(tx_ids) or len(set(eq_ids)) != len(eq_ids):
            raise ValueError("the same transaction_id/equipment_id appears more than once in items")
        return self


class BatchItemError(BaseModel):
    code: str
    message: str
    status: int
    details: dict | None = None


class BatchItemResult(BaseModel):
    index: int
    ok: bool
    equipment_id: str | None = None
    transaction_id: str | None = None
    transaction_no: str | None = None
    # Cuffs still outstanding on this transaction after the item (Cryo-Cuff).
    cuffs_outstanding: CuffCounts | None = None
    error: BatchItemError | None = None


class BatchResponse(BaseModel):
    total: int
    succeeded: int
    failed: int
    results: list[BatchItemResult]
