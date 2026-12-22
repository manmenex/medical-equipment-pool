"""Read-only list of every device currently in the defective state.

One row per equipment whose status is ``unavailable_defective``, joined to the
latest closed receipt that marked it defective (``condition_on_return`` =
``defective``). No repair/PM workflow and no new state: this only reads. HN is
never selected. A device that became defective without a receipt (e.g. marked
directly) is still listed, with its receipt fields empty.

D41: each row also says why (``defect_reason``), when and by whom. The source is
the LATER of the latest closed defective receipt and the latest manual mark
(status history ``available_at_pool`` -> ``unavailable_defective``); voided
receipts are never closed, and soft-deleted equipment is excluded.
"""
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, joinedload

from app.models.equipment import Equipment, EquipmentStatus, EquipmentStatusHistory
from app.models.master_data import Ward
from app.models.user import User
from app.models.transaction import BorrowTransaction, ReceiptOutcome, TransactionStatus
from app.services.equipment_badge import badge_text
from app.services.system_notes import clean_label, operator_note


@dataclass
class DefectiveRow:
    equipment_id: uuid.UUID
    bcm_code: str | None
    equipment_name: str
    category: str | None
    brand: str | None
    model: str | None
    source_badge: str | None
    transaction_no: str | None
    received_at: datetime | None
    receipt_ward: str | None
    dispatch_ward: str | None
    receiver: str | None
    notes: str | None
    days_since: int | None
    defect_reason: str | None = None
    marked_at: datetime | None = None
    marked_by: str | None = None
    source: str | None = None  # 'receipt' | 'manual' | None (no record)


async def build_report(
    db: AsyncSession, category_id: uuid.UUID | None = None, now: datetime | None = None
) -> list[DefectiveRow]:
    now = now or datetime.now(timezone.utc)
    receipt_ward = aliased(Ward)
    dispatch_ward = aliased(Ward)
    stmt = (
        select(Equipment, BorrowTransaction, receipt_ward.name, dispatch_ward.name)
        .outerjoin(BorrowTransaction, BorrowTransaction.id == _latest_receipt_id())
        .outerjoin(receipt_ward, receipt_ward.id == BorrowTransaction.receipt_ward_id)
        .outerjoin(dispatch_ward, dispatch_ward.id == BorrowTransaction.ward_id)
        .options(
            joinedload(Equipment.category),
            joinedload(BorrowTransaction.received_by_user),
        )
        .where(Equipment.status == EquipmentStatus.UNAVAILABLE_DEFECTIVE, Equipment.deleted_at.is_(None))
    )
    if category_id is not None:
        stmt = stmt.where(Equipment.category_id == category_id)
    found = (await db.execute(stmt)).unique().all()
    manual = await _latest_manual_marks(db, [eq.id for eq, *_ in found])
    rows: list[DefectiveRow] = []
    for eq, tx, r_ward, d_ward in found:
        received = None
        if tx is not None and tx.returned_at is not None:
            received = _utc(tx.returned_at)
        mark = manual.get(eq.id)
        if mark is not None and (received is None or _utc(mark[0].changed_at) > received):
            hist, who = mark
            at = _utc(hist.changed_at)
            rows.append(
                DefectiveRow(
                    equipment_id=eq.id, bcm_code=eq.bcm_code, equipment_name=eq.equipment_name,
                    category=eq.category.name if eq.category else None, brand=eq.brand, model=eq.model,
                    source_badge=badge_text(eq.equipment_source), transaction_no=None, received_at=None,
                    receipt_ward=None, dispatch_ward=None, receiver=None, notes=None,
                    days_since=max((now - at).days, 0), defect_reason=(hist.reason or None),
                    marked_at=at, marked_by=who, source="manual",
                )
            )
            continue
        receiver = (
            (clean_label(tx.receipt_keyer_label) or (tx.received_by_user.full_name if tx.received_by_user else None))
            if tx
            else None
        )
        rows.append(
            DefectiveRow(
                equipment_id=eq.id,
                bcm_code=eq.bcm_code,
                equipment_name=eq.equipment_name,
                category=eq.category.name if eq.category else None,
                brand=eq.brand,
                model=eq.model,
                source_badge=badge_text(eq.equipment_source),
                transaction_no=tx.transaction_no if tx else None,
                received_at=received,
                receipt_ward=r_ward or d_ward,
                dispatch_ward=d_ward,
                receiver=receiver,
                notes=(operator_note(tx.notes) or None) if tx and tx.notes and tx.notes.strip() else None,
                days_since=max((now - received).days, 0) if received else None,
                defect_reason=(tx.defect_reason or None) if tx else None,
                marked_at=received,
                marked_by=receiver,
                source="receipt" if tx else None,
            )
        )
    # Sort key: the receipt time, or the manual mark time.
    # Newest receipt first; devices with no receipt time sink to the end.
    rows.sort(key=lambda r: (r.marked_at is None, -(r.marked_at.timestamp()) if r.marked_at else 0))
    return rows


def _latest_receipt_id():
    """Scalar subquery: id of the latest defective receipt for the equipment."""
    inner = (
        select(BorrowTransaction.id)
        .where(
            BorrowTransaction.equipment_id == Equipment.id,
            BorrowTransaction.status == TransactionStatus.CLOSED,
            BorrowTransaction.condition_on_return == ReceiptOutcome.DEFECTIVE.value,
        )
        .order_by(BorrowTransaction.returned_at.desc(), BorrowTransaction.created_at.desc())
        .limit(1)
        .correlate(Equipment)
        .scalar_subquery()
    )
    return inner


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


async def _latest_manual_marks(db: AsyncSession, equipment_ids: list[uuid.UUID]) -> dict:
    """equipment_id -> (history row, marker's display name) of the newest manual
    mark-defective (``available_at_pool`` -> ``unavailable_defective``)."""
    if not equipment_ids:
        return {}
    result = await db.execute(
        select(EquipmentStatusHistory, User.full_name)
        .outerjoin(User, User.id == EquipmentStatusHistory.changed_by_user_id)
        .where(
            EquipmentStatusHistory.equipment_id.in_(equipment_ids),
            EquipmentStatusHistory.from_status == EquipmentStatus.AVAILABLE_AT_POOL.value,
            EquipmentStatusHistory.to_status == EquipmentStatus.UNAVAILABLE_DEFECTIVE.value,
        )
        .order_by(EquipmentStatusHistory.changed_at.desc())
    )
    out: dict = {}
    for hist, name in result.all():
        out.setdefault(hist.equipment_id, (hist, name))
    return out
