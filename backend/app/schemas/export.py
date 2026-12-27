import uuid
from datetime import datetime
from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field


class ExportEquipment(BaseModel):
    id: str
    bcm_code: str | None
    name: str
    category: str | None


class ExportWard(BaseModel):
    id: str
    code: str
    name: str


class ExportEventOut(BaseModel):
    seq: int
    event_id: str
    event_type: str
    event_time: datetime
    transaction_id: str
    transaction_no: str
    equipment: ExportEquipment
    ward: ExportWard | None
    dispatch_type: str | None
    routine_round: str | None
    receipt_outcome: str | None
    operator_name: str | None
    # D29/sixth set: "legacy_sheet" when the legacy sheet sync created this
    # side of the transaction, else "app" (the keying tool skips legacy rows).
    origin: str = "app"
    keyer_label: str | None = None
    contact_name: str | None = None
    # Decrypted HN. Present ONLY for an hn-scoped key on the dedicated HN
    # listener from an allowed peer; always null otherwise.
    hn: str | None = None
    # D28 (additive): the transaction's status ("open", "closed" or "voided"),
    # and compensating-event markers. Correction events never carry HN.
    transaction_status: str | None = None
    correction: bool = False
    corrects_event_id: str | None = None


class ExportEventsPage(BaseModel):
    events: list[ExportEventOut]
    # Pass as ``after`` on the next poll. Equals the request's ``after`` when
    # the page is empty, so it is always safe to persist.
    next_cursor: int
    has_more: bool


class ExportCursorOut(BaseModel):
    cursor: int


class ExportKeyCreate(BaseModel):
    name: str
    scope_hn: bool = False
    scope_keying_report: bool = False
    scope_nsmart_sync: bool = False

    model_config = ConfigDict(str_strip_whitespace=True, str_min_length=1, str_max_length=100)


class ExportKeyOut(BaseModel):
    id: str
    name: str
    key_prefix: str
    scope_hn: bool = False
    scope_keying_report: bool = False
    scope_nsmart_sync: bool = False
    created_at: datetime
    revoked_at: datetime | None
    last_used_at: datetime | None


class ExportKeyCreated(ExportKeyOut):
    # Shown exactly once, at creation.
    key: str


# --- D34 keying status report-back -------------------------------------------

KeyingStatusValue = Literal["keyed", "failed", "manual", "skipped"]


class KeyingReport(BaseModel):
    """One keying report. ``extra="forbid"``: HN (or any other field) is
    rejected with 422, never ignored."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    event_id: uuid.UUID
    status: KeyingStatusValue
    nsmart_ref: str | None = Field(default=None, max_length=64)
    keyed_at: datetime
    message: str | None = Field(default=None, max_length=200)


class KeyingStatusBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reports: list[KeyingReport] = Field(min_length=1, max_length=500)


class KeyingRejected(BaseModel):
    event_id: str
    reason: str


class KeyingStatusResult(BaseModel):
    accepted: int
    rejected: list[KeyingRejected]


class KeyingBadge(BaseModel):
    # pending | keyed | failed | manual | skipped | cancelled
    status: str
    nsmart_ref: str | None = None
    message: str | None = None
    keyed_at: datetime | None = None
    # A compensated/withdrawn event of this type was keyed: check N Smart.
    superseded_keyed: bool = False


class TransactionKeying(BaseModel):
    dispatch: KeyingBadge | None = None
    receipt: KeyingBadge | None = None


class KeyingLookup(BaseModel):
    items: dict[str, TransactionKeying]


# --- D35 N Smart per-type loan counts ------------------------------------------


class TypeCountIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    type: str = Field(min_length=1, max_length=100)
    total: int = Field(ge=0, le=1_000_000)
    available: int = Field(ge=0, le=1_000_000)
    lent: int = Field(ge=0, le=1_000_000)


class TypeCountsBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    counts: list[TypeCountIn] = Field(max_length=100)
    reported_at: datetime


class TypeCountsResult(BaseModel):
    accepted: int


# --- D42 N Smart vs MEP mismatches ---------------------------------------------

MismatchKind = Literal["nsmart_lent_mep_returned", "mep_out_nsmart_not_lent", "ward_differs"]


class NsmartMismatchItemIn(BaseModel):
    # extra="forbid": no HN or any other field is ever accepted.
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    bcm_code: str = Field(min_length=1, max_length=100)
    kind: MismatchKind
    nsmart_dept: str | None = Field(default=None, max_length=100)
    nsmart_order: str | None = Field(default=None, max_length=64)
    nsmart_borrowed_at: str | None = Field(default=None, max_length=64)


class NsmartMismatchBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    snapshot_at: AwareDatetime
    items: list[NsmartMismatchItemIn] = Field(max_length=2000)


class NsmartMismatchResult(BaseModel):
    accepted: int


# --- D55 (PM/CAL PR1) hospital-wide register from N Smart -------------------

class NsmartDeviceIn(BaseModel):
    # extra="forbid": no HN or any other field is ever accepted.
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    bcm_code: str = Field(min_length=1, max_length=100)
    item_no: str | None = Field(default=None, max_length=64)
    equipment_name: str | None = Field(default=None, max_length=255)
    equipment_type: str | None = Field(default=None, max_length=255)
    brand: str | None = Field(default=None, max_length=255)
    model: str | None = Field(default=None, max_length=255)
    serial_number: str | None = Field(default=None, max_length=255)
    department: str | None = Field(default=None, max_length=255)
    nsmart_status: str | None = Field(default=None, max_length=100)


class NsmartDeviceBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    synced_at: AwareDatetime
    items: list[NsmartDeviceIn] = Field(max_length=2000)


class NsmartFullSyncComplete(BaseModel):
    """Sent once after every batch of one full N Smart pass was posted.
    ``started_at`` = the ``synced_at`` used for those batches."""
    model_config = ConfigDict(extra="forbid")

    started_at: AwareDatetime


class NsmartFullSyncResult(BaseModel):
    marked_missing: int
    still_missing: int


class NsmartDeviceResult(BaseModel):
    inserted: int
    updated: int
    unchanged: int


# --- D61 N Smart loan status per Pool device ---------------------------------

class NsmartLoanDeviceIn(BaseModel):
    # extra="forbid": no HN or any other field is ever accepted.
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    bcm_code: str = Field(min_length=1, max_length=100)
    state: Literal["borrowed", "returned"]
    slip_no: str | None = Field(default=None, max_length=64)
    department: str | None = Field(default=None, max_length=100)


class NsmartLoanStatusBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    read_at: AwareDatetime
    devices: list[NsmartLoanDeviceIn] = Field(max_length=2000)


class NsmartLoanStatusResult(BaseModel):
    accepted: int
    rejected: int
