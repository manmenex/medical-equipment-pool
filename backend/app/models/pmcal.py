"""D51/D52 (PM/CAL PR4): reschedules of PM/CAL jobs, owned by this system.

N Smart stays the system of record for the job itself (nsmart_pmcal_jobs is a
mirror); a reschedule is this system's own history row, keyed by the mirror's
stable job_key so it survives a re-sync. Latest non-cancelled row wins; rows
are never deleted, only cancelled. No foreign keys (FK-count policy, 0050/0058).
"""
import uuid
from datetime import date, datetime, time

from sqlalchemy import CheckConstraint, Date, Index, String, Text, Time, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.mixins import UTCDateTime, UUIDPKMixin

RESCHEDULE_REASONS = ("vendor", "bme", "department", "no_po", "not_found", "other")


class PmcalReschedule(UUIDPKMixin, Base):
    __tablename__ = "pmcal_reschedules"
    __table_args__ = (
        CheckConstraint(
            "reason IN ('vendor', 'bme', 'department', 'no_po', 'not_found', 'other')",
            name="ck_pmcal_reschedule_reason",
        ),
        Index("ix_pmcal_reschedules_job_key_created", "job_key", "created_at"),
    )

    job_key: Mapped[str] = mapped_column(String(200), nullable=False)
    new_date: Mapped[date] = mapped_column(Date, nullable=False)
    new_time: Mapped[time | None] = mapped_column(Time, nullable=True)
    reason: Mapped[str] = mapped_column(String(20), nullable=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, server_default=func.now(), nullable=False)
    cancelled_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    cancelled_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
