"""Read-only history of defective episodes (D41 follow-up, Owner request 2026-12-07).

One *episode* = a device becoming defective (a closed receipt with outcome
``defective``, or a manual mark in the status history) until it is made usable
again ("ใช้งานได้แล้ว", ``unavailable_defective`` -> ``available_at_pool``),
decommissioned, or is still defective. Built purely from existing rows
(``equipment_status_history`` + ``borrow_transactions``): no new state, no
repair/PM tracking field, no HN (never selected into the output), soft-deleted
equipment excluded, voided receipts are never closed so never a source.
"""
import uuid
from dataclasses import dataclass
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import exists, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, joinedload

from app.models.equipment import Equipment, EquipmentStatus, EquipmentStatusHistory
from app.models.master_data import Ward
from app.models.transaction import BorrowTransaction, ReceiptOutcome, TransactionStatus
from app.models.user import User
from app.services.equipment_badge import badge_text
from app.services.system_notes import clean_label

_BKK = ZoneInfo("Asia/Bangkok")
_RECEIPT_REASON_PREFIX = "Returned as"  # history rows written by the receipt service
_DEFECTIVE = EquipmentStatus.UNAVAILABLE_DEFECTIVE.value


@dataclass
class HistoryRow:
    equipment_id: uuid.UUID
    bcm_code: str | None
    equipment_name: str
    category: str | None
    brand: str | None
    model: str | None
    source_badge: str | None
    defect_started_at: datetime | None
    defect_source: str  # 'receipt' | 'manual' | 'unknown'
    defect_reason: str | None
    marked_by: str | None
    transaction_no: str | None
    receipt_ward: str | None
    dispatch_ward: str | None
    ended_at: datetime | None
    end_kind: str  # 'usable' | 'decommissioned' | 'dispatched' | 'ongoing' | 'unknown'
    fix_note: str | None
    ended_by: str | None
    duration_days: int | None
    ongoing: bool


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _bkk_date(value: datetime) -> date:
    return _utc(value).astimezone(_BKK).date()


async def build_history(
    db: AsyncSession,
    *,
    category_id: uuid.UUID | None = None,
    equipment_id: uuid.UUID | None = None,
    bcm: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = 500,
    now: datetime | None = None,
) -> tuple[int, list[HistoryRow]]:
    now = now or datetime.now(timezone.utc)
    ever_defective = or_(
        Equipment.status == EquipmentStatus.UNAVAILABLE_DEFECTIVE,
        exists().where(
            EquipmentStatusHistory.equipment_id == Equipment.id, EquipmentStatusHistory.to_status == _DEFECTIVE
        ),
        exists().where(
            BorrowTransaction.equipment_id == Equipment.id,
            BorrowTransaction.status == TransactionStatus.CLOSED,
            BorrowTransaction.condition_on_return == ReceiptOutcome.DEFECTIVE.value,
        ),
    )
    stmt = (
        select(Equipment)
        .options(joinedload(Equipment.category))
        .where(Equipment.deleted_at.is_(None), ever_defective)
    )
    if category_id is not None:
        stmt = stmt.where(Equipment.category_id == category_id)
    if equipment_id is not None:
        stmt = stmt.where(Equipment.id == equipment_id)
    if bcm and bcm.strip():
        stmt = stmt.where(Equipment.bcm_code.ilike(f"%{bcm.strip()}%"))
    equipment = list((await db.execute(stmt)).unique().scalars().all())
    ids = [e.id for e in equipment]
    if not ids:
        return 0, []
    hist_by_eq: dict[uuid.UUID, list[tuple[EquipmentStatusHistory, str | None]]] = {}
    hist_result = await db.execute(
        select(EquipmentStatusHistory, User.full_name)
        .outerjoin(User, User.id == EquipmentStatusHistory.changed_by_user_id)
        .where(EquipmentStatusHistory.equipment_id.in_(ids))
        .order_by(EquipmentStatusHistory.changed_at.asc())
    )
    for h, who in hist_result.all():
        hist_by_eq.setdefault(h.equipment_id, []).append((h, who))
    receipt_ward, dispatch_ward = aliased(Ward), aliased(Ward)
    rx_result = await db.execute(
        select(BorrowTransaction, receipt_ward.name, dispatch_ward.name)
        .outerjoin(receipt_ward, receipt_ward.id == BorrowTransaction.receipt_ward_id)
        .outerjoin(dispatch_ward, dispatch_ward.id == BorrowTransaction.ward_id)
        .options(joinedload(BorrowTransaction.received_by_user))
        .where(
            BorrowTransaction.equipment_id.in_(ids),
            BorrowTransaction.status == TransactionStatus.CLOSED,
            BorrowTransaction.condition_on_return == ReceiptOutcome.DEFECTIVE.value,
            BorrowTransaction.returned_at.is_not(None),
        )
    )
    rx_by_eq: dict[uuid.UUID, list[tuple[BorrowTransaction, str | None, str | None]]] = {}
    for tx, r_ward, d_ward in rx_result.unique().all():
        rx_by_eq.setdefault(tx.equipment_id, []).append((tx, r_ward, d_ward))

    rows: list[HistoryRow] = []
    for eq in equipment:
        rows.extend(_episodes(eq, hist_by_eq.get(eq.id, []), rx_by_eq.get(eq.id, []), now))

    def in_range(r: HistoryRow) -> bool:
        if date_from is None and date_to is None:
            return True
        if r.defect_started_at is None:
            return False
        d = _bkk_date(r.defect_started_at)
        return (date_from is None or d >= date_from) and (date_to is None or d <= date_to)

    rows = [r for r in rows if in_range(r)]
    rows.sort(
        key=lambda r: (r.defect_started_at is None, -(r.defect_started_at.timestamp()) if r.defect_started_at else 0)
    )
    return len(rows), rows[:limit]


def _episodes(eq: Equipment, history: list, receipts: list, now: datetime) -> list[HistoryRow]:
    # 1. Start events. Receipt starts come ONLY from closed, non-voided defective
    # receipts (their own history rows, reason "Returned as ...", are skipped, so a
    # back-dated receipt is never counted twice and an undone receipt never
    # leaves a phantom episode). Manual starts come only from other
    # ->unavailable_defective history rows.
    starts: list[dict] = []
    for h, who in history:
        if h.to_status != _DEFECTIVE or h.from_status == _DEFECTIVE:
            continue
        if (h.reason or "").startswith(_RECEIPT_REASON_PREFIX):
            continue
        starts.append(
            {"at": _utc(h.changed_at), "source": "manual", "reason": (h.reason or None), "who": who, "tx": None,
             "receipt_ward": None, "dispatch_ward": None}
        )
    for tx, r_w, d_w in receipts:
        starts.append(_receipt_start(tx, r_w, d_w, _utc(tx.returned_at)))
    starts.sort(key=lambda s: s["at"])

    # 2. End events: any move out of the defective state.
    ends = [
        (_utc(h.changed_at), h, who)
        for h, who in history
        if h.from_status == _DEFECTIVE and h.to_status != _DEFECTIVE
    ]
    ends.sort(key=lambda e: e[0])

    out: list[HistoryRow] = []
    currently_defective = eq.status == EquipmentStatus.UNAVAILABLE_DEFECTIVE
    kinds = {
        EquipmentStatus.AVAILABLE_AT_POOL.value: "usable",
        EquipmentStatus.DECOMMISSIONED.value: "decommissioned",
        EquipmentStatus.ISSUED_TO_WARD.value: "dispatched",  # D8: dispatched while defective
    }
    for i, s in enumerate(starts):
        nxt = starts[i + 1]["at"] if i + 1 < len(starts) else None
        end = next((e for e in ends if e[0] >= s["at"] and (nxt is None or e[0] <= nxt)), None)
        if end is not None:
            at, h, who = end
            out.append(_row(eq, s, at, kinds.get(h.to_status, "unknown"), (h.reason or None), who, now))
        elif nxt is None and currently_defective:
            out.append(_row(eq, s, None, "ongoing", None, None, now))
        else:  # ended without a recorded transition (legacy data)
            out.append(_row(eq, s, None, "unknown", None, None, now))
    if currently_defective and not any(r.end_kind == "ongoing" for r in out):
        s = {"at": None, "source": "unknown", "reason": None, "who": None, "tx": None,
             "receipt_ward": None, "dispatch_ward": None}
        out.append(_row(eq, s, None, "ongoing", None, None, now))
    return out


def _receipt_start(tx: BorrowTransaction, r_ward: str | None, d_ward: str | None, at: datetime) -> dict:
    who = clean_label(tx.receipt_keyer_label) or (tx.received_by_user.full_name if tx.received_by_user else None)
    return {
        "at": _utc(tx.returned_at) if tx.returned_at else at, "source": "receipt",
        "reason": (tx.defect_reason or None), "who": who, "tx": tx.transaction_no,
        "receipt_ward": r_ward or d_ward, "dispatch_ward": d_ward,
    }


def _row(eq: Equipment, s: dict, ended_at: datetime | None, kind: str, note: str | None,
         ended_by: str | None, now: datetime) -> HistoryRow:
    start = s["at"]
    duration = None
    if start is not None and (ended_at is not None or kind == "ongoing"):
        duration = max(((ended_at or now) - start).days, 0)
    return HistoryRow(
        equipment_id=eq.id, bcm_code=eq.bcm_code, equipment_name=eq.equipment_name,
        category=eq.category.name if eq.category else None, brand=eq.brand, model=eq.model,
        source_badge=badge_text(eq.equipment_source), defect_started_at=start, defect_source=s["source"],
        defect_reason=s["reason"], marked_by=s["who"], transaction_no=s["tx"],
        receipt_ward=s["receipt_ward"], dispatch_ward=s["dispatch_ward"], ended_at=ended_at, end_kind=kind,
        fix_note=note, ended_by=ended_by, duration_days=duration, ongoing=kind == "ongoing",
    )
