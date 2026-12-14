"""D55 (PM/CAL PR1): hospital-wide equipment register synced from N Smart.

Written only by the connector worker (``nsmart_sync`` key scope). Upsert by
``lower(trim(bcm_code))``; each item is the full current record from N Smart,
so every field is overwritten (an omitted field clears). Devices missing from a
batch are left as they are (no deletion in PR1). A Pool device is linked at
read time by the same key; demo/loan devices are never linked (D55). Nothing
here changes equipment, transactions or any state, and nothing calls N Smart.
"""
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.equipment import EQUIPMENT_SOURCE_POOL, Equipment
from app.models.nsmart_register import NsmartDevice

FIELDS = ("item_no", "equipment_name", "equipment_type", "brand", "model", "serial_number",
          "department", "nsmart_status")


def bcm_key(code: str | None) -> str:
    # Must match the SQL side exactly: lower(trim(bcm_code)).
    return (code or "").strip().lower()


def _utc(dt: datetime) -> datetime:
    return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


@dataclass
class UpsertResult:
    inserted: int = 0
    updated: int = 0
    unchanged: int = 0


async def upsert_devices(db: AsyncSession, synced_at: datetime, items) -> UpsertResult:
    """Idempotent. Items repeating one BCM key collapse to the last. Does not commit."""
    latest: dict[str, object] = {}
    for it in items:
        latest[bcm_key(it.bcm_code)] = it
    result = UpsertResult()
    if not latest:
        return result
    at = _utc(synced_at)
    existing = {
        row.bcm_key: row
        for row in (await db.execute(select(NsmartDevice).where(NsmartDevice.bcm_key.in_(list(latest))))).scalars()
    }
    for key, it in latest.items():
        values = {f: (getattr(it, f) or None) for f in FIELDS}
        values["bcm_code"] = it.bcm_code.strip()
        row = existing.get(key)
        if row is None:
            db.add(NsmartDevice(bcm_key=key, synced_at=at, **values))
            result.inserted += 1
            continue
        changed = any(getattr(row, f) != v for f, v in values.items())
        for f, v in values.items():
            setattr(row, f, v)
        row.synced_at = at
        if row.missing_since is not None:
            row.missing_since = None
            changed = True
        if changed:
            result.updated += 1
        else:
            result.unchanged += 1
    await db.flush()
    return result


async def complete_full_sync(db: AsyncSession, started_at: datetime) -> tuple[int, int]:
    """Mark every device not sent since ``started_at`` as missing from N Smart.
    Already-missing devices keep their first ``missing_since``. Returns
    (newly marked, total missing). Does not commit."""
    at = _utc(started_at)
    now = datetime.now(timezone.utc)
    marked = (await db.execute(
        update(NsmartDevice)
        .where(NsmartDevice.synced_at < at, NsmartDevice.missing_since.is_(None))
        .values(missing_since=now)
        .execution_options(synchronize_session=False)
    )).rowcount or 0
    total = (await db.execute(
        select(func.count()).select_from(NsmartDevice).where(NsmartDevice.missing_since.is_not(None))
    )).scalar_one()
    return marked, total


async def list_devices(db: AsyncSession, *, q: str | None, linked: bool | None, offset: int, limit: int,
                       missing: bool | None = None):
    pool_eq = (
        select(Equipment.id.label("eq_id"), func.lower(func.trim(Equipment.bcm_code)).label("k"))
        .where(Equipment.equipment_source == EQUIPMENT_SOURCE_POOL, Equipment.deleted_at.is_(None),
               Equipment.bcm_code.is_not(None))
        .subquery()
    )
    base = select(NsmartDevice, pool_eq.c.eq_id).outerjoin(pool_eq, pool_eq.c.k == NsmartDevice.bcm_key)
    if q:
        like = f"%{q.strip().lower()}%"
        base = base.where(or_(
            NsmartDevice.bcm_key.like(like),
            func.lower(func.coalesce(NsmartDevice.equipment_name, "")).like(like),
            func.lower(func.coalesce(NsmartDevice.department, "")).like(like),
            func.lower(func.coalesce(NsmartDevice.serial_number, "")).like(like),
        ))
    if missing is True:
        base = base.where(NsmartDevice.missing_since.is_not(None))
    elif missing is False:
        base = base.where(NsmartDevice.missing_since.is_(None))
    if linked is True:
        base = base.where(pool_eq.c.eq_id.is_not(None))
    elif linked is False:
        base = base.where(pool_eq.c.eq_id.is_(None))
    total = (await db.execute(select(func.count()).select_from(base.subquery()))).scalar_one()
    rows = (await db.execute(base.order_by(NsmartDevice.bcm_key).offset(offset).limit(limit))).all()
    last = (await db.execute(select(func.max(NsmartDevice.synced_at)))).scalar_one()
    return rows, total, last
