"""D51/D52 (PM/CAL PR3): read side of the PM/CAL mirror. No patient data."""
import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel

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
