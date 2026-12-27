"""D55 (PM/CAL PR1): hospital-wide equipment register synced from N Smart.

N Smart is the system of record (D51). Rows are written only by the connector
worker through ``POST /export/nsmart-devices`` (``nsmart_sync`` key scope);
users never edit them. Keyed by BCM Code, compared as ``lower(trim())`` like
D42. A Pool device is linked at read time by the same key; demo/loan devices
(D14/D27) are never linked. No FK on purpose (display/sync data must never
block equipment changes; see the FK policy in 0050). Holds no patient data.
"""
from datetime import date, datetime

from sqlalchemy import JSON, Boolean, CheckConstraint, Date, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.mixins import UTCDateTime, UUIDPKMixin


class NsmartDevice(UUIDPKMixin, Base):
    __tablename__ = "nsmart_devices"

    # lower(trim(bcm_code)); the unique upsert key.
    bcm_key: Mapped[str] = mapped_column(String(100), nullable=False, unique=True, index=True)
    bcm_code: Mapped[str] = mapped_column(String(100), nullable=False)
    item_no: Mapped[str | None] = mapped_column(String(64))
    equipment_name: Mapped[str | None] = mapped_column(String(255))
    equipment_type: Mapped[str | None] = mapped_column(String(255))
    brand: Mapped[str | None] = mapped_column(String(255))
    model: Mapped[str | None] = mapped_column(String(255))
    serial_number: Mapped[str | None] = mapped_column(String(255))
    department: Mapped[str | None] = mapped_column(String(255))
    nsmart_status: Mapped[str | None] = mapped_column(String(100))
    first_seen_at: Mapped[datetime] = mapped_column(UTCDateTime, server_default=func.now(), nullable=False)
    synced_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    # Set when a completed full sync did not include this device ("ไม่พบใน N Smart");
    # cleared as soon as the device is sent again. Never deleted.
    missing_since: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


PMCAL_KINDS = ("PM", "CAL")


class NsmartPmcalJob(UUIDPKMixin, Base):
    """D51/D52 (PM/CAL PR2): one PM or CAL work-order line mirrored from N Smart.

    Written only by the connector worker; a completed full pass removes lines no
    longer in N Smart (N Smart is the record; this is a mirror). Our own data
    about a job (reschedules, commands) lives in other tables keyed by
    ``kind:work_order`` and is never removed by a sync. No FK, no patient data.
    """

    __tablename__ = "nsmart_pmcal_jobs"
    __table_args__ = (CheckConstraint("kind IN ('PM', 'CAL')", name="ck_nsmart_pmcal_jobs_kind"),)

    # f"{kind}:{work_order}:{item_no or ''}" -- the unique upsert key.
    job_key: Mapped[str] = mapped_column(String(200), nullable=False, unique=True, index=True)
    kind: Mapped[str] = mapped_column(String(3), nullable=False, index=True)
    work_order: Mapped[str] = mapped_column(String(64), nullable=False)
    item_no: Mapped[str | None] = mapped_column(String(64))
    bcm_code: Mapped[str | None] = mapped_column(String(100))
    bcm_key: Mapped[str | None] = mapped_column(String(100), index=True)
    equipment_name: Mapped[str | None] = mapped_column(String(255))
    department: Mapped[str | None] = mapped_column(String(255))
    brand: Mapped[str | None] = mapped_column(String(255))
    model: Mapped[str | None] = mapped_column(String(255))
    serial_number: Mapped[str | None] = mapped_column(String(255))
    risk_level: Mapped[str | None] = mapped_column(String(50))
    job_type: Mapped[str | None] = mapped_column(String(255))
    vendor: Mapped[str | None] = mapped_column(String(255))
    team: Mapped[str | None] = mapped_column(String(255))
    frequency_months: Mapped[int | None] = mapped_column(Integer)
    plan_date: Mapped[date | None] = mapped_column(Date, index=True)
    # N Smart plan year the line was read under (s_byear). A full pass prunes
    # only lines of the year it read, never other years (review of PR 399).
    pmcal_year: Mapped[int | None] = mapped_column(Integer, index=True)
    distribute_date: Mapped[date | None] = mapped_column(Date)
    complete_date: Mapped[date | None] = mapped_column(Date)
    job_status: Mapped[str | None] = mapped_column(String(100))
    result: Mapped[str | None] = mapped_column(String(255))
    engineer_comments: Mapped[str | None] = mapped_column(String(2000))
    # None = not checked yet; links to the file live in N Smart (D54).
    has_attachment: Mapped[bool | None] = mapped_column(Boolean)
    synced_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)


class NsmartFormOptions(Base):
    """D52 (PM/CAL PR2): dropdown choices of an N Smart close form, refreshed by
    the worker each sync (legacy ``options`` tab). One row per form."""

    __tablename__ = "nsmart_form_options"

    form: Mapped[str] = mapped_column(String(30), primary_key=True)
    options: Mapped[dict] = mapped_column(JSON, nullable=False)
    synced_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)


class NsmartSyncStatus(Base):
    """D52 (PM/CAL PR2): last run of each connector job, reported by the worker.
    A failed run never touches synced data, so users keep the previous data and
    see the error here."""

    __tablename__ = "nsmart_sync_status"

    job: Mapped[str] = mapped_column(String(30), primary_key=True)
    last_started_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_ok: Mapped[bool | None] = mapped_column(Boolean)
    last_success_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_error: Mapped[str | None] = mapped_column(String(500))
    counts: Mapped[dict | None] = mapped_column(JSON)
    worker_host: Mapped[str | None] = mapped_column(String(100))
    received_at: Mapped[datetime] = mapped_column(UTCDateTime, server_default=func.now(), nullable=False)
