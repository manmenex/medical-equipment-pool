"""D51/D52 (PM/CAL PR4): reschedules of PM/CAL jobs.

This system's own history (N Smart is not written; a reschedule is not sent
anywhere). Latest non-cancelled row wins; rows are cancelled, never deleted.
The N Smart plan date is unchanged; the derived state counts from the latest
reschedule date (Owner 2026-12-21, see pmcal_service._due_date).
"""
import uuid
from datetime import datetime, timezone

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.exceptions import ConflictError, ResourceNotFoundError
from app.models.nsmart_register import NsmartPmcalJob
from app.models.pmcal import PmcalReschedule
from app.models.user import User


async def _job(db: AsyncSession, job_id: uuid.UUID) -> NsmartPmcalJob:
    job = await db.get(NsmartPmcalJob, job_id)
    if job is None:
        raise ResourceNotFoundError("PM/CAL job not found")
    return job


async def history(db: AsyncSession, job_id: uuid.UUID) -> list[dict]:
    job = await _job(db, job_id)
    creator, canceller = aliased(User), aliased(User)
    rows = (await db.execute(
        select(PmcalReschedule, creator.full_name, canceller.full_name)
        .outerjoin(creator, creator.id == PmcalReschedule.created_by)
        .outerjoin(canceller, canceller.id == PmcalReschedule.cancelled_by)
        .where(PmcalReschedule.job_key == job.job_key)
        .order_by(PmcalReschedule.created_at.desc(), PmcalReschedule.id.desc())
    )).all()
    out, seen_current = [], False
    for r, cname, xname in rows:
        current = not seen_current and r.cancelled_at is None
        seen_current = seen_current or current
        out.append({"id": r.id, "new_date": r.new_date, "new_time": r.new_time, "reason": r.reason,
                    "note": r.note, "created_by_name": cname, "created_at": r.created_at,
                    "cancelled_at": r.cancelled_at, "cancelled_by_name": xname, "current": current})
    return out


async def add(db: AsyncSession, job_id: uuid.UUID, data, user_id: uuid.UUID) -> None:
    job = await _job(db, job_id)
    db.add(PmcalReschedule(job_key=job.job_key, new_date=data.new_date, new_time=data.new_time,
                           reason=data.reason, note=data.note, created_by=user_id,
                           created_at=datetime.now(timezone.utc)))
    await db.commit()


async def cancel(db: AsyncSession, reschedule_id: uuid.UUID, user_id: uuid.UUID) -> uuid.UUID:
    r = await db.get(PmcalReschedule, reschedule_id)
    if r is None:
        raise ResourceNotFoundError("Reschedule not found")
    # Conditional update: of two concurrent cancels only one wins.
    res = await db.execute(
        update(PmcalReschedule)
        .where(PmcalReschedule.id == reschedule_id, PmcalReschedule.cancelled_at.is_(None))
        .values(cancelled_at=datetime.now(timezone.utc), cancelled_by=user_id)
    )
    if res.rowcount != 1:
        await db.rollback()
        raise ConflictError("Reschedule is already cancelled")
    await db.commit()
    job_id = (await db.execute(select(NsmartPmcalJob.id).where(NsmartPmcalJob.job_key == r.job_key))).scalar()
    return job_id


async def current_for(db: AsyncSession, job_keys: list[str]) -> dict[str, tuple[PmcalReschedule | None, int]]:
    """Latest non-cancelled reschedule and the history count per job_key."""
    if not job_keys:
        return {}
    rows = (await db.execute(
        select(PmcalReschedule).where(PmcalReschedule.job_key.in_(job_keys))
        .order_by(PmcalReschedule.job_key, PmcalReschedule.created_at.desc(), PmcalReschedule.id.desc())
    )).scalars().all()
    out: dict[str, tuple[PmcalReschedule | None, int]] = {}
    for r in rows:
        cur, n = out.get(r.job_key, (None, 0))
        if cur is None and r.cancelled_at is None:
            cur = r
        out[r.job_key] = (cur, n + 1)
    return out
