"""D51/D52 (PM/CAL PR3): read side of the PM/CAL mirror. No patient data."""
import uuid
from datetime import date, datetime, time
from typing import Literal

from pydantic import BaseModel, Field, model_validator

# Derived from the mirrored dates, not from N Smart's free-text status:
# done = has a complete date; overdue = not done and plan date before today
# (Bangkok); due = not done and plan date today or later (or no plan date).
PmcalState = Literal["done", "overdue", "due"]


class PmcalJobOut(BaseModel):
    id: uuid.UUID
    kind: str
    work_order: str
    item_no: str | None
    bcm_code: str | None
    equipment_name: str | None
    department: str | None
    brand: str | None
    model: str | None
    serial_number: str | None
    risk_level: str | None
    job_type: str | None
    vendor: str | None
    team: str | None
    frequency_months: int | None
    plan_date: date | None
    complete_date: date | None
    job_status: str | None
    result: str | None
    has_attachment: bool | None
    pmcal_year: int | None
    state: PmcalState
    # Pool device with the same BCM Code (equipment_source = pool), if any.
    pool_equipment_id: uuid.UUID | None
    synced_at: datetime
    # D52 PR4: this system's latest non-cancelled reschedule, if any.
    reschedule: "PmcalCurrentReschedule | None" = None
    reschedule_count: int = 0


class PmcalJobPage(BaseModel):
    items: list[PmcalJobOut]
    total: int
    last_synced_at: datetime | None


class PmcalKindSummary(BaseModel):
    kind: str
    total: int
    done: int
    overdue: int
    due: int
    due_this_month: int


class PmcalSummary(BaseModel):
    kinds: list[PmcalKindSummary]
    departments: list[str]
    years: list[int]
    last_synced_at: datetime | None


class PmcalDepartmentCount(BaseModel):
    department: str | None
    total: int
    done: int
    overdue: int
    due: int


class PmcalDayCount(BaseModel):
    day: date
    kind: str
    total: int
    done: int
    overdue: int
    due: int


RescheduleReason = Literal["vendor", "bme", "department", "no_po", "not_found", "other"]


class PmcalRescheduleIn(BaseModel):
    new_date: date
    new_time: time | None = None
    reason: RescheduleReason
    note: str | None = Field(None, max_length=500)

    @model_validator(mode="after")
    def _other_needs_note(self):
        self.note = (self.note or "").strip() or None
        if self.reason == "other" and not self.note:
            raise ValueError("'other' needs a note")
        if not 2000 <= self.new_date.year <= 2100:
            raise ValueError("'new_date' is out of range")
        return self


class PmcalRescheduleOut(BaseModel):
    id: uuid.UUID
    new_date: date
    new_time: time | None
    reason: RescheduleReason
    note: str | None
    created_by_name: str | None
    created_at: datetime
    cancelled_at: datetime | None
    cancelled_by_name: str | None
    # True for the latest non-cancelled row, the one that counts.
    current: bool


class PmcalCurrentReschedule(BaseModel):
    new_date: date
    new_time: time | None
    reason: RescheduleReason


PmcalJobOut.model_rebuild()
