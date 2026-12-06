"""Read-only list of every device currently in the defective state.

One row per equipment whose status is ``unavailable_defective``, joined to the
latest closed receipt that marked it defective (``condition_on_return`` =
``defective``). No repair/PM workflow and no new state: this only reads. HN is
never selected. A device that became defective without a receipt (e.g. marked
directly) is still listed, with its receipt fields empty.
"""
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, joinedload

from app.models.equipment import Equipment, EquipmentStatus
from app.models.master_data import Ward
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
        .where(Equipment.status == EquipmentStatus.UNAVAILABLE_DEFECTIVE)
    )
    if category_id is not None:
        stmt = stmt.where(Equipment.category_id == category_id)
    rows: list[DefectiveRow] = []
    for eq, tx, r_ward, d_ward in (await db.execute(stmt)).unique().all():
        received = None
        if tx is not None and tx.returned_at is not None:
            received = tx.returned_at if tx.returned_at.tzinfo else tx.returned_at.replace(tzinfo=timezone.utc)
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
                receiver=(
                    (clean_label(tx.receipt_keyer_label) or (tx.received_by_user.full_name if tx.received_by_user else None))
                    if tx
                    else None
                ),
                notes=(operator_note(tx.notes) or None) if tx and tx.notes and tx.notes.strip() else None,
                days_since=max((now - received).days, 0) if received else None,
            )
        )
    # Newest receipt first; devices with no receipt time sink to the end.
    rows.sort(key=lambda r: (r.received_at is None, -(r.received_at.timestamp()) if r.received_at else 0))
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
