"""D52 (PM/CAL PR2): store what the N Smart connector worker sends.

Nothing here calls N Smart, changes equipment or transactions, or reads HN.
A failed worker run reports status only; synced data stays as it was.
"""
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.nsmart_register import NsmartFormOptions, NsmartPmcalJob, NsmartSyncStatus
from app.services.nsmart_register_service import UpsertResult, bcm_key

# A job not reported for this long is shown as stale (worker down / host off).
STALE_AFTER = timedelta(hours=3)
JOBS = ("devices", "pmcal")

PMCAL_FIELDS = ("item_no", "bcm_code", "equipment_name", "department", "brand", "model", "serial_number",
                "risk_level", "job_type", "vendor", "team", "frequency_months", "plan_date", "pmcal_year", "distribute_date",
                "complete_date", "job_status", "result", "engineer_comments", "has_attachment")


def _utc(dt: datetime) -> datetime:
    return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def job_key(kind: str, work_order: str, item_no: str | None) -> str:
    return f"{kind}:{work_order.strip()}:{(item_no or '').strip()}"


def _blank(v):
    return None if isinstance(v, str) and not v else v


async def upsert_pmcal(db: AsyncSession, synced_at: datetime, items) -> UpsertResult:
    """Idempotent upsert by (kind, work_order, item_no). Each item is the full
    line; every field is overwritten. Does not commit."""
    latest = {job_key(it.kind, it.work_order, it.item_no): it for it in items}
    result = UpsertResult()
    if not latest:
        return result
    at = _utc(synced_at)
    existing = {
        r.job_key: r
        for r in (await db.execute(select(NsmartPmcalJob).where(NsmartPmcalJob.job_key.in_(list(latest))))).scalars()
    }
    for key, it in latest.items():
        values = {f: _blank(getattr(it, f)) for f in PMCAL_FIELDS}
        values["bcm_key"] = bcm_key(values["bcm_code"]) or None
        row = existing.get(key)
        if row is None:
            db.add(NsmartPmcalJob(job_key=key, kind=it.kind, work_order=it.work_order, synced_at=at, **values))
            result.inserted += 1
            continue
        changed = any(getattr(row, f) != v for f, v in values.items())
        for f, v in values.items():
            setattr(row, f, v)
        row.synced_at = at
        if changed:
            result.updated += 1
        else:
            result.unchanged += 1
    await db.flush()
    return result


async def prune_pmcal(db: AsyncSession, started_at: datetime, kinds: list[str], year: int) -> int:
    """After a completed full pass of plan ``year``: remove lines of ``kinds``
    and that year not sent since ``started_at`` (no longer in N Smart). Lines
    of other years (or without a year) are never touched. Does not commit."""
    res = await db.execute(
        delete(NsmartPmcalJob)
        .where(NsmartPmcalJob.kind.in_(kinds), NsmartPmcalJob.pmcal_year == year,
               NsmartPmcalJob.synced_at < _utc(started_at))
        .execution_options(synchronize_session=False)
    )
    return res.rowcount or 0


async def put_form_options(db: AsyncSession, form: str, options: dict, synced_at: datetime) -> None:
    row = await db.get(NsmartFormOptions, form)
    if row is None:
        db.add(NsmartFormOptions(form=form, options=options, synced_at=_utc(synced_at)))
    else:
        row.options, row.synced_at = options, _utc(synced_at)
    await db.flush()


async def record_status(db: AsyncSession, p) -> None:
    row = await db.get(NsmartSyncStatus, p.job)
    if row is None:
        row = NsmartSyncStatus(job=p.job)
        db.add(row)
    row.last_started_at, row.last_finished_at = _utc(p.started_at), _utc(p.finished_at)
    row.last_ok, row.worker_host = p.ok, p.host
    row.received_at = datetime.now(timezone.utc)
    if p.ok:
        row.last_success_at, row.last_error, row.counts = _utc(p.finished_at), None, p.counts
    else:
        # Keep counts and last_success_at of the last good run.
        row.last_error = p.error or "ไม่ทราบสาเหตุ"
    await db.flush()


async def list_status(db: AsyncSession, now: datetime | None = None) -> list[dict]:
    now = now or datetime.now(timezone.utc)
    rows = {r.job: r for r in (await db.execute(select(NsmartSyncStatus))).scalars()}
    out = []
    for job in JOBS:
        r = rows.get(job)
        fin = _utc(r.last_finished_at) if r and r.last_finished_at else None
        out.append({
            "job": job,
            "last_started_at": r.last_started_at if r else None,
            "last_finished_at": fin,
            "last_ok": r.last_ok if r else None,
            "last_success_at": r.last_success_at if r else None,
            "last_error": r.last_error if r else None,
            "counts": r.counts if r else None,
            "worker_host": r.worker_host if r else None,
            "stale": fin is None or now - fin > STALE_AFTER,
        })
    return out
