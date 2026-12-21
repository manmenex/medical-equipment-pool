"""Smart ward suggestions for the Borrow / Return ward picker (Owner 2026-12-14).

Read-only: derived from the caller's own existing transactions (voided and
soft-deleted equipment excluded, last 30 days); no new table, no HN.

Source 1 (statistics): within one shift instance the caller's consecutive
wards form "previous -> next" transitions (LAG over the caller's events). A
run of the same ward counts once (a multi-device job is several rows), and a
ward never follows itself. Given the caller's latest ward in the current
shift instance, the most frequent next wards are suggested ("next"); without
one, the caller's most frequent wards for this shift ("frequent").
Source 2 (fill): numeric neighbours of the latest ward by name ("neighbour").
"""
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal

from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.reporting_time import business_date_and_shift, business_date_and_shift_sql
from app.models.equipment import Equipment
from app.models.master_data import Ward
from app.models.transaction import BorrowTransaction, TransactionStatus

LIMIT = 4
WINDOW_DAYS = 30
Kind = Literal["dispatch", "receipt"]

_NAME_RE = re.compile(r"^(?P<prefix>\D*?)\s*(?P<num>\d+)\s*(?P<suffix>[^\W\d_]*)\s*$")


def _events(kind: Kind, user_id: uuid.UUID, since: datetime):
    """(ward_id, ts, business_date, shift) of the user's live events of this kind."""
    tx = BorrowTransaction
    if kind == "dispatch":
        ward, ts, actor = tx.ward_id, tx.borrowed_at, tx.borrower_user_id
    else:
        ward, ts, actor = func.coalesce(tx.receipt_ward_id, tx.ward_id), tx.returned_at, tx.received_by_user_id
    bd, sh = business_date_and_shift_sql(ts)
    return (
        select(ward.label("ward_id"), ts.label("ts"), bd.label("bd"), sh.label("sh"))
        .join(Equipment, Equipment.id == tx.equipment_id)
        .where(
            actor == user_id,
            ts.is_not(None),
            ts >= since,
            tx.status != TransactionStatus.VOIDED,
            Equipment.deleted_at.is_(None),
            ward.is_not(None),
        )
    )


def _parse(name: str):
    m = _NAME_RE.match(name.strip())
    if not m:
        return None
    return m["prefix"].strip().lower(), int(m["num"]), m["suffix"].lower()


def _neighbours(last: Ward, wards: list[Ward], taken: set[uuid.UUID], room: int) -> list[Ward]:
    ref = _parse(last.name)
    if ref is None or room <= 0:
        return []
    prefix, n0, suffix = ref
    scored = []
    for w in wards:
        if w.id in taken or w.id == last.id:
            continue
        p = _parse(w.name)
        if p is None or p[0] != prefix:
            continue
        d = p[1] - n0
        if abs(d) > 3 or (d == 0 and p[2] == suffix):
            continue
        scored.append(((p[2] != suffix, abs(d), d < 0, w.name), w))
    scored.sort(key=lambda t: t[0])
    return [w for _, w in scored[:room]]


async def suggest_wards(
    db: AsyncSession, *, user_id: uuid.UUID, kind: Kind, now: datetime | None = None
) -> list[dict]:
    now = now or datetime.now(timezone.utc)
    cur_bd, cur_sh = business_date_and_shift(now)
    ev = _events(kind, user_id, now - timedelta(days=WINDOW_DAYS)).subquery("ev")
    this_shift = and_(ev.c.sh == cur_sh.value)

    last_ward_id = (
        await db.execute(
            select(ev.c.ward_id)
            .where(this_shift, ev.c.bd == cur_bd)
            .order_by(ev.c.ts.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    prev = func.lag(ev.c.ward_id).over(partition_by=(ev.c.bd, ev.c.sh), order_by=ev.c.ts).label("prev")
    lagged = select(ev.c.ward_id, prev).where(this_shift).subquery("lagged")

    out: list[tuple[uuid.UUID, str]] = []
    if last_ward_id is not None:
        rows = await db.execute(
            select(lagged.c.ward_id, func.count().label("n"))
            .where(lagged.c.prev == last_ward_id, lagged.c.ward_id != last_ward_id)
            .group_by(lagged.c.ward_id)
            .order_by(func.count().desc(), lagged.c.ward_id)
            .limit(LIMIT)
        )
        out = [(r.ward_id, "next") for r in rows]
    if len(out) < LIMIT:
        rows = await db.execute(
            select(lagged.c.ward_id, func.count().label("n"))
            .where(lagged.c.prev.is_(None) | (lagged.c.prev != lagged.c.ward_id))
            .group_by(lagged.c.ward_id)
            .order_by(func.count().desc(), lagged.c.ward_id)
            .limit(LIMIT)
        )
        seen = {i for i, _ in out} | {last_ward_id}
        out += [(r.ward_id, "frequent") for r in rows if r.ward_id not in seen]

    wards = list((await db.execute(select(Ward))).scalars())
    by_id = {w.id: w for w in wards}
    result = [(by_id[i], r) for i, r in out if i in by_id]
    if last_ward_id in by_id:
        nexts = [x for x in result if x[1] == "next"]
        taken = {w.id for w, _ in nexts} | {last_ward_id}
        neigh = [(w, "neighbour") for w in _neighbours(by_id[last_ward_id], wards, taken, LIMIT - len(nexts))]
        taken |= {w.id for w, _ in neigh}
        result = nexts + neigh + [x for x in result if x[1] == "frequent" and x[0].id not in taken]
    return [{"ward_id": str(w.id), "name": w.name, "reason": r} for w, r in result[:LIMIT]]
