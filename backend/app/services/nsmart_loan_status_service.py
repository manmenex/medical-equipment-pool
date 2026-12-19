"""D61: latest N Smart loan state per Pool device, reported by the external keying tool.

Display only. Nothing here changes equipment, transactions or any state, calls
N Smart, or is read by a lifecycle/report/export path. Upsert by equipment id;
an older ``read_at`` never overwrites a newer stored one. Codes that match no
Pool device (unknown, demo/loan) are counted as rejected. No HN is stored."""
import uuid
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.equipment import EQUIPMENT_SOURCE_POOL, Equipment
from app.models.export import NsmartLoanStatus


def _utc(dt: datetime) -> datetime:
    return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _norm(code: str | None) -> str:
    # Same key as D42: lower(trim(bcm_code)).
    return (code or "").strip().lower()


async def upsert_snapshot(db: AsyncSession, read_at: datetime, devices) -> tuple[int, int]:
    """Returns (accepted, rejected). Does not commit."""
    read_at = _utc(read_at)
    latest = {_norm(d.bcm_code): d for d in devices}  # repeated code: last wins
    eqs: dict[str, Equipment] = {}
    if latest:
        rows = (await db.execute(
            select(Equipment).where(
                func.lower(func.trim(Equipment.bcm_code)).in_(list(latest)),
                Equipment.deleted_at.is_(None),
                Equipment.equipment_source == EQUIPMENT_SOURCE_POOL,
                Equipment.returned_to_owner_at.is_(None),
            )
        )).scalars().all()
        for e in rows:
            eqs.setdefault(_norm(e.bcm_code), e)
    existing: dict[uuid.UUID, NsmartLoanStatus] = {}
    if eqs:
        for r in (await db.execute(
            select(NsmartLoanStatus).where(NsmartLoanStatus.equipment_id.in_([e.id for e in eqs.values()]))
        )).scalars().all():
            existing[r.equipment_id] = r
    accepted = 0
    for key, d in latest.items():
        eq = eqs.get(key)
        if eq is None:
            continue
        accepted += 1
        slip = (d.slip_no or None) if d.state == "borrowed" else None
        dept = (d.department or None) if d.state == "borrowed" else None
        row = existing.get(eq.id)
        if row is None:
            db.add(NsmartLoanStatus(equipment_id=eq.id, bcm_code=eq.bcm_code, state=d.state,
                                    slip_no=slip, department=dept, read_at=read_at))
        elif _utc(row.read_at) <= read_at:
            row.bcm_code, row.state, row.slip_no, row.department, row.read_at = eq.bcm_code, d.state, slip, dept, read_at
    await db.flush()
    return accepted, len(devices) - accepted
