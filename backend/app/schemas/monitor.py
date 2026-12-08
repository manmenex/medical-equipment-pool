"""Roadmap PR32 (D9) Monitor page: read-only event rows.

Explicit whitelist of fields. Roadmap PR29: only the ``has_hn`` indicator is
exposed -- the HN itself is revealed solely by the audited
POST /transactions/{id}/reveal-hn (D1/D9), never listed here.
"""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel

from app.schemas.checklist import Checks, CuffCounts
from app.schemas.common import Page, UUIDStr


class MonitorWard(BaseModel):
    id: UUIDStr | None = None
    name: str | None = None


class MonitorOperator(BaseModel):
    id: UUIDStr | None = None
    full_name: str | None = None


class MonitorEquipment(BaseModel):
    id: UUIDStr
    bcm_code: str | None = None
    name: str
    category: str | None = None
    # Roadmap PR33 (D14): source badge ("pool" | "demo" | "loan").
    equipment_source: str = "pool"


class MonitorCorrectionLink(BaseModel):
    """D28 read-only link between a voided dispatch and the transaction that
    recorded the corrected event. Derived from ``corrected_by_transaction_id``;
    a different device means change device, the same device means switch action."""

    type: Literal["change_device", "switch_action"]
    transaction_id: UUIDStr
    equipment_id: UUIDStr
    bcm_code: str | None = None
    # Kind of the event that transaction recorded for this correction.
    kind: Literal["dispatch", "receipt"]


class MonitorEvent(BaseModel):
    id: UUIDStr
    kind: Literal["dispatch", "receipt"]
    event_at: datetime
    business_date: date
    shift: Literal["day", "night"]
    ward: MonitorWard
    # D37: receipt events only -- the ward the device was returned from, set only
    # when it differs from the dispatch ward. Not transfer tracking.
    returned_from_ward: MonitorWard | None = None
    operator: MonitorOperator
    equipment: MonitorEquipment
    receipt_outcome: Literal["usable", "defective"] | None = None
    close_reason: str | None = None
    # D22: display-only BME keyer label of sheet-synced rows (this event's side).
    keyer_label: str | None = None
    # Roadmap PR27 (D7): the ward-side contact name recorded on this event's
    # side (dispatch_contact_name for dispatch events, receipt_contact_name for
    # receipt events). Never a patient name.
    ward_contact_name: str | None = None
    # Roadmap PR28 (D4/D10): the checklist recorded on this event's side;
    # checklist_kind is the transaction's snapshot.
    checklist_kind: str | None = None
    checks: Checks | None = None
    # Roadmap PR28 (D11): cuffs of this transaction still outstanding (null
    # when it never issued cuffs).
    cuffs_outstanding: CuffCounts | None = None
    # Roadmap PR29 (D1): the transaction (``id``) has a patient HN recorded.
    has_hn: bool = False
    # Roadmap PR34 (D15): a dispatch event whose transaction is still open, so the
    # UI can offer "add HN" (open and no HN = Standby). Always False for receipts.
    is_open: bool = False
    # D28 (read-only): a voided dispatch (listed only with include_voided=true),
    # its reason, and the correction links in either direction.
    voided: bool = False
    void_reason: str | None = None
    corrected_to: MonitorCorrectionLink | None = None
    corrected_from: MonitorCorrectionLink | None = None


class MonitorEventsPage(Page[MonitorEvent]):
    """`total` is computed only for the first page (no cursor); later pages
    return null so the count is not repeated on every "load more"."""

    total: int | None = None
