"""D42: N Smart vs MEP mismatch snapshot reported by the external keying tool.

Display only. Nothing here changes equipment, transactions or any state, calls
N Smart, or is read by a lifecycle/report/export path. Each report replaces the
previous snapshot entirely. Equipment is resolved from ``bcm_code`` at read time
(unknown codes are kept and shown as unknown). No HN is ever selected or stored.
"""
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.equipment import EQUIPMENT_SOURCE_POOL, Equipment
from app.models.export import MISMATCH_KINDS, NsmartMismatch, NsmartMismatchSnapshot
from app.models.master_data import Ward
from app.models.transaction import BorrowTransaction, TransactionStatus

STALE_AFTER = timedelta(hours=1)


def _utc(dt: datetime) -> datetime:
    return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _norm(code: str | None) -> str:
    # Must match the SQL side exactly: lower(trim(bcm_code)). No internal-space collapsing.
    return (code or "").strip().lower()


async def replace_snapshot(db: AsyncSession, snapshot_at: datetime, items) -> int:
    """Replace the whole snapshot. ``snapshot_at`` is normalised to UTC. Items that
    repeat the same (bcm_code, kind) collapse to one (the last wins). Does not commit."""
    latest: dict[tuple[str, str], object] = {}
    for it in items:
        latest[(_norm(it.bcm_code), it.kind)] = it
    await db.execute(delete(NsmartMismatch))
    await db.execute(delete(NsmartMismatchSnapshot))
    for it in latest.values():
        db.add(NsmartMismatch(
            bcm_code=it.bcm_code.strip(), kind=it.kind, nsmart_dept=it.nsmart_dept or None,
            nsmart_order=it.nsmart_order or None, nsmart_borrowed_at=it.nsmart_borrowed_at or None,
        ))
    db.add(NsmartMismatchSnapshot(id=1, snapshot_at=_utc(snapshot_at), item_count=len(latest)))
    await db.flush()
    return len(latest)


@dataclass
class MismatchRow:
    bcm_code: str
    kind: str
    nsmart_dept: str | None
    nsmart_order: str | None
    nsmart_borrowed_at: str | None
    equipment_id: uuid.UUID | None
    equipment_name: str | None
    mep_status: str | None
    mep_open_dispatch: bool
    mep_ward: str | None
    maybe_resolved: bool


@dataclass
class MismatchReport:
    has_snapshot: bool
    snapshot_at: datetime | None
    received_at: datetime | None
    age_minutes: int | None
    stale: bool
    items: list[MismatchRow]


def _maybe_resolved(kind: str, known: bool, open_dispatch: bool, ward_names: tuple[str | None, str | None],
                    nsmart_dept: str | None) -> bool:
    """True when this system's CURRENT state already agrees with what N Smart showed.
    Unknown devices are never flagged."""
    if not known:
        return False
    if kind == "nsmart_lent_mep_returned":
        return open_dispatch  # N Smart says lent; MEP now shows it out
    if kind == "mep_out_nsmart_not_lent":
        return not open_dispatch  # N Smart says not lent; MEP no longer shows it out
    # ward_differs: no longer out here, or the open dispatch ward now equals N Smart's department
    if not open_dispatch:
        return True
    dept = _norm(nsmart_dept)
    return bool(dept) and dept in {_norm(w) for w in ward_names if w}


async def build_report(db: AsyncSession, now: datetime | None = None) -> MismatchReport:
    now = _utc(now) if now else datetime.now(timezone.utc)
    snap = (await db.execute(select(NsmartMismatchSnapshot))).scalars().first()
    if snap is None:
        return MismatchReport(False, None, None, None, False, [])
    snapshot_at = _utc(snap.snapshot_at)
    age = max(now - snapshot_at, timedelta(0))
    rows = (await db.execute(select(NsmartMismatch))).scalars().all()

    codes = {_norm(r.bcm_code) for r in rows}
    eq_by_code: dict[str, Equipment] = {}
    if codes:
        eqs = (await db.execute(
            select(Equipment).where(
                func.lower(func.trim(Equipment.bcm_code)).in_(codes), Equipment.deleted_at.is_(None)
            )
        )).scalars().all()
        # A code can collide (demo/loan devices keep a serial in the BCM field): prefer a
        # pool device, then one not returned to its owner. There is no soft-delete column.
        eqs = sorted(eqs, key=lambda e: (e.equipment_source != EQUIPMENT_SOURCE_POOL, e.returned_to_owner_at is not None))
        for e in eqs:
            eq_by_code.setdefault(_norm(e.bcm_code), e)
    open_ward: dict[uuid.UUID, tuple[str | None, str | None]] = {}
    if eq_by_code:
        q = (
            select(BorrowTransaction.equipment_id, Ward.name, Ward.code)
            .outerjoin(Ward, Ward.id == BorrowTransaction.ward_id)
            .where(
                BorrowTransaction.status == TransactionStatus.OPEN,
                BorrowTransaction.equipment_id.in_([e.id for e in eq_by_code.values()]),
            )
        )
        for eq_id, name, code in (await db.execute(q)).all():
            open_ward[eq_id] = (name, code)

    order = {k: i for i, k in enumerate(MISMATCH_KINDS)}
    out: list[MismatchRow] = []
    for r in sorted(rows, key=lambda r: (order.get(r.kind, 99), _norm(r.bcm_code))):
        eq = eq_by_code.get(_norm(r.bcm_code))
        is_open = eq is not None and eq.id in open_ward
        wards = open_ward.get(eq.id, (None, None)) if eq is not None else (None, None)
        out.append(MismatchRow(
            bcm_code=r.bcm_code, kind=r.kind, nsmart_dept=r.nsmart_dept, nsmart_order=r.nsmart_order,
            nsmart_borrowed_at=r.nsmart_borrowed_at,
            equipment_id=eq.id if eq else None,
            equipment_name=eq.equipment_name if eq else None,
            mep_status=getattr(eq.status, "value", eq.status) if eq else None,
            mep_open_dispatch=is_open, mep_ward=wards[0] if is_open else None,
            maybe_resolved=_maybe_resolved(r.kind, eq is not None, is_open, wards, r.nsmart_dept),
        ))
    return MismatchReport(True, snapshot_at, _utc(snap.received_at), int(age.total_seconds() // 60),
                          age > STALE_AFTER, out)
