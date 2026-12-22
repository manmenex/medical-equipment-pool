"""D52 (PM/CAL PR2): payloads the N Smart connector worker sends, and the
sync status users read. extra="forbid" everywhere: no HN or other field."""
import json
from datetime import date, datetime
from typing import Any, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator

PmcalKind = Literal["PM", "CAL"]
SyncJob = Literal["devices", "pmcal"]


class PmcalJobIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    kind: PmcalKind
    work_order: str = Field(min_length=1, max_length=64, pattern=r"^[0-9A-Za-z\-/]+$")
    item_no: str | None = Field(default=None, max_length=64)
    bcm_code: str | None = Field(default=None, max_length=100)
    equipment_name: str | None = Field(default=None, max_length=255)
    department: str | None = Field(default=None, max_length=255)
    brand: str | None = Field(default=None, max_length=255)
    model: str | None = Field(default=None, max_length=255)
    serial_number: str | None = Field(default=None, max_length=255)
    risk_level: str | None = Field(default=None, max_length=50)
    job_type: str | None = Field(default=None, max_length=255)
    vendor: str | None = Field(default=None, max_length=255)
    team: str | None = Field(default=None, max_length=255)
    frequency_months: int | None = Field(default=None, ge=0, le=240)
    plan_date: date | None = None
    pmcal_year: int | None = Field(default=None, ge=2000, le=2100)
    distribute_date: date | None = None
    complete_date: date | None = None
    job_status: str | None = Field(default=None, max_length=100)
    result: str | None = Field(default=None, max_length=255)
    engineer_comments: str | None = Field(default=None, max_length=2000)
    has_attachment: bool | None = None


class PmcalJobBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    synced_at: AwareDatetime
    items: list[PmcalJobIn] = Field(max_length=2000)


class PmcalFullSyncComplete(BaseModel):
    model_config = ConfigDict(extra="forbid")

    started_at: AwareDatetime
    # Only kinds whose full pass finished are pruned (a failed CAL pass must
    # not wipe CAL lines).
    kinds: list[PmcalKind] = Field(min_length=1, max_length=2)
    # Only lines of this plan year are pruned; other years are never touched.
    year: int = Field(ge=2000, le=2100)


class UpsertCounts(BaseModel):
    inserted: int
    updated: int
    unchanged: int


class PmcalFullSyncResult(BaseModel):
    removed: int


class FormOptionsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    form: str = Field(min_length=1, max_length=30, pattern=r"^[a-z0-9_]+$")
    # Legacy shape: {key: [[value, text], ...], key_by: {child: parent}}.
    options: dict[str, Any] = Field(max_length=50)
    synced_at: AwareDatetime

    @field_validator("options")
    @classmethod
    def _small(cls, v):
        if len(json.dumps(v, ensure_ascii=False)) > 200_000:
            raise ValueError("options too large")
        return v


class SyncStatusIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    job: SyncJob
    ok: bool
    started_at: AwareDatetime
    finished_at: AwareDatetime
    error: str | None = Field(default=None, max_length=500)
    counts: dict[str, int] | None = Field(default=None, max_length=20)
    host: str | None = Field(default=None, max_length=100)


class SyncStatusOut(BaseModel):
    job: str
    last_started_at: datetime | None
    last_finished_at: datetime | None
    last_ok: bool | None
    last_success_at: datetime | None
    last_error: str | None
    counts: dict | None
    worker_host: str | None
    stale: bool
