from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import InvalidInputError
from app.core.redis import cache_get, cache_set
from app.models.equipment import Equipment, EquipmentStatus
from app.models.master_data import EquipmentCategory
from app.models.transaction import BorrowTransaction, TransactionStatus


SOURCE_FILTERS = ("all", "pool", "demo", "loan")


def _count_filters(source: str) -> list:
    """The one set of filters behind every dashboard equipment count.

    Soft-deleted and returned-to-owner (D14) devices never count; retired
    (decommissioned) devices do, as their own status. Shared by the summary
    cards and the category breakdown so the two cannot drift apart.
    """
    filters = [Equipment.deleted_at.is_(None), Equipment.returned_to_owner_at.is_(None)]
    if source != "all":
        filters.append(Equipment.equipment_source == source)
    return filters


async def get_category_breakdown(db: AsyncSession, status: str = "all", source: str = "all") -> dict:
    """Counts per equipment category for a status ("all" or one of the four) and source."""
    if source not in SOURCE_FILTERS:
        raise InvalidInputError(f"source must be one of: {', '.join(SOURCE_FILTERS)}.")
    valid_statuses = {s.value for s in EquipmentStatus}
    if status != "all" and status not in valid_statuses:
        raise InvalidInputError(f"status must be 'all' or one of: {', '.join(sorted(valid_statuses))}.")
    filters = _count_filters(source)
    if status != "all":
        filters.append(Equipment.status == EquipmentStatus(status))
    count = func.count()
    stmt = (
        select(Equipment.category_id, EquipmentCategory.name, count)
        .outerjoin(EquipmentCategory, EquipmentCategory.id == Equipment.category_id)
        .where(*filters)
        .group_by(Equipment.category_id, EquipmentCategory.name)
        .order_by(count.desc(), EquipmentCategory.name)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        {"category_id": str(cid) if cid else None, "category_name": name, "count": c} for cid, name, c in rows
    ]
    return {"total": sum(i["count"] for i in items), "items": items}


async def get_summary(db: AsyncSession, source: str = "all") -> dict:
    # Roadmap PR33 (D14): counts include demo/loan with a source filter
    # (all/pool/demo/loan); devices returned to their owner never count.
    if source not in SOURCE_FILTERS:
        raise InvalidInputError(f"source must be one of: {', '.join(SOURCE_FILTERS)}.")
    cache_key = "dashboard:summary" if source == "all" else f"dashboard:summary:{source}"
    cached = await cache_get(cache_key)
    if cached:
        return cached

    filters = _count_filters(source)
    stmt = select(Equipment.status, func.count()).where(*filters).group_by(Equipment.status)
    rows = (await db.execute(stmt)).all()
    counts = {status.value: 0 for status in EquipmentStatus}
    total = 0
    for status_value, count in rows:
        key = status_value.value if hasattr(status_value, "value") else status_value
        counts[key] = count
        total += count

    result = {
        "total": total,
        "available_at_pool": counts.get("available_at_pool", 0),
        "issued_to_ward": counts.get("issued_to_ward", 0),
        "unavailable_defective": counts.get("unavailable_defective", 0),
        "decommissioned": counts.get("decommissioned", 0),
    }
    await cache_set(cache_key, result, ttl_seconds=15)
    return result


async def get_borrow_trend(db: AsyncSession, days: int = 30) -> list[dict]:
    cache_key = f"dashboard:trend:{days}"
    cached = await cache_get(cache_key)
    if cached:
        return cached

    since = date.today() - timedelta(days=days)
    stmt = (
        select(func.date(BorrowTransaction.borrowed_at), func.count())
        .where(
            func.date(BorrowTransaction.borrowed_at) >= since,
            BorrowTransaction.status != TransactionStatus.VOIDED,
        )
        .group_by(func.date(BorrowTransaction.borrowed_at))
        .order_by(func.date(BorrowTransaction.borrowed_at))
    )
    rows = (await db.execute(stmt)).all()
    result = [{"date": str(d), "count": c} for d, c in rows]
    await cache_set(cache_key, result, ttl_seconds=60)
    return result


async def get_top_borrowed(db: AsyncSession, limit: int = 10) -> list[dict]:
    cache_key = f"dashboard:top:{limit}"
    cached = await cache_get(cache_key)
    if cached:
        return cached

    stmt = (
        select(
            Equipment.id,
            Equipment.asset_number,
            Equipment.equipment_name,
            func.count(BorrowTransaction.id).label("borrow_count"),
        )
        .join(BorrowTransaction, BorrowTransaction.equipment_id == Equipment.id)
        .where(BorrowTransaction.status != TransactionStatus.VOIDED)
        .group_by(Equipment.id, Equipment.asset_number, Equipment.equipment_name)
        .order_by(func.count(BorrowTransaction.id).desc())
        .limit(limit)
    )
    rows = (await db.execute(stmt)).all()
    result = [
        {
            "equipment_id": str(eid),
            "asset_number": asset_number,
            "equipment_name": name,
            "borrow_count": count,
        }
        for eid, asset_number, name, count in rows
    ]
    await cache_set(cache_key, result, ttl_seconds=60)
    return result
