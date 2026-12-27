"""Roadmap PR32 (D9/D13): read-only Monitor feed of dispatch/receipt events.

Never writes; never touches the dispatch/receipt services.
"""

import uuid
from datetime import date, datetime, time, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import and_, func, or_, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.services.system_notes import clean_label
from app.api.v1.deps import EQUIPMENT_POOL_OPERATION_ROLES, require_roles
from app.core.exceptions import InvalidInputError
from app.core.reporting_time import business_date_and_shift, business_date_and_shift_sql
from app.db.session import get_db
from app.models.equipment import Equipment
from app.models.master_data import EquipmentCategory, Ward
from app.models.transaction import BorrowTransaction, ReceiptOutcome, TransactionStatus
from app.crud import cuff as cuff_crud
from app.models.user import User
from app.schemas.monitor import (
    MonitorCorrectionLink,
    MonitorEquipment,
    MonitorEvent,
    MonitorEventsPage,
    MonitorOperator,
    MonitorWard,
)
from app.utils.pagination import decode_cursor, encode_cursor
from app.utils.parsing import parse_uuid

_BKK = timezone(timedelta(hours=7))


def _local_8am_utc(d: date) -> datetime:
    return datetime.combine(d, time(8, 0), tzinfo=_BKK).astimezone(timezone.utc)


# Longest business-date window one request may cover (inclusive of both ends).
MAX_RANGE_DAYS = 92

router = APIRouter(prefix="/monitor", tags=["monitor"])


@router.get("/events", response_model=MonitorEventsPage)
async def list_events(
    kind: Literal["dispatch", "receipt"] = "dispatch",
    business_date_from: date | None = None,
    business_date_to: date | None = None,
    ward_id: str | None = None,
    q: str | None = None,
    category: str | None = None,
    include_voided: bool = False,
    count_only: bool = False,
    limit: int = Query(default=50, ge=1, le=200),
    cursor: str | None = None,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    if business_date_from is not None and business_date_to is not None and business_date_from > business_date_to:
        raise InvalidInputError("'business_date_from' must not be after 'business_date_to'")
    if (
        business_date_from is not None
        and business_date_to is not None
        and (business_date_to - business_date_from).days + 1 > MAX_RANGE_DAYS
    ):
        raise InvalidInputError(f"The business-date range must not exceed {MAX_RANGE_DAYS} days")
    ward_uuid: uuid.UUID | None = parse_uuid(ward_id, "ward_id")

    tx = BorrowTransaction
    op = aliased(User)
    rw = aliased(Ward)  # D37: ward chosen at return
    is_dispatch = kind == "dispatch"
    event_col = tx.borrowed_at if is_dispatch else tx.returned_at
    op_id_col = tx.borrower_user_id if is_dispatch else tx.received_by_user_id

    filters = [event_col.is_not(None)]
    # D28: voided rows never count; include_voided only lists them (dispatch
    # side) so the UI can show a correction in place.
    not_voided = tx.status != TransactionStatus.VOIDED
    if not include_voided:
        filters.append(not_voided)
    if ward_uuid is not None:
        # Receipts are filed under the ward they were returned at (D37), falling back to the dispatch ward.
        if is_dispatch:
            filters.append(tx.ward_id == ward_uuid)
        else:
            filters.append(func.coalesce(tx.receipt_ward_id, tx.ward_id) == ward_uuid)
    if business_date_from is not None or business_date_to is not None:
        bd_expr, _ = business_date_and_shift_sql(event_col)
        # Loose UTC bound first so the event-time index is usable; the exact
        # business-date predicate below stays authoritative.
        if business_date_from is not None:
            filters.append(event_col >= _local_8am_utc(business_date_from - timedelta(days=1)))
            filters.append(bd_expr >= business_date_from)
        if business_date_to is not None:
            filters.append(event_col < _local_8am_utc(business_date_to + timedelta(days=1)))
            filters.append(bd_expr <= business_date_to)
    cat = category.strip() if category else ""
    if cat:
        # Owner 2026-12-14: filter by device type on the server, not on the loaded page.
        filters.append(EquipmentCategory.name == cat)
    if q and q.strip():
        like = f"%{q.strip().lower()}%"
        contact_col = tx.dispatch_contact_name if is_dispatch else tx.receipt_contact_name
        filters.append(
            or_(
                func.lower(Equipment.bcm_code).like(like),
                func.lower(op.full_name).like(like),
                func.lower(contact_col).like(like),
            )
        )

    # `total` is only computed for the first page (a cursor page repeats the same
    # count), and only joins what the filters need: the Equipment/operator joins
    # exist for the `q` search alone (Equipment is a NOT NULL FK, so the join
    # never changes the count).
    total: int | None = None
    if cursor is None:
        count_filters = [*filters, not_voided] if include_voided else filters
        count_stmt = select(func.count()).select_from(tx).where(and_(*count_filters))
        if (q and q.strip()) or cat:
            count_stmt = count_stmt.join(Equipment, Equipment.id == tx.equipment_id).outerjoin(op, op.id == op_id_col)
        if cat:
            count_stmt = count_stmt.outerjoin(EquipmentCategory, EquipmentCategory.id == Equipment.category_id)
        total = (await db.execute(count_stmt)).scalar_one()
    if count_only:
        return MonitorEventsPage(items=[], next_cursor=None, total=total)

    base = (
        select(tx, Equipment, EquipmentCategory.name, Ward.name, op, rw.name)
        .join(Equipment, Equipment.id == tx.equipment_id)
        .outerjoin(EquipmentCategory, EquipmentCategory.id == Equipment.category_id)
        .outerjoin(Ward, Ward.id == tx.ward_id)
        .outerjoin(rw, rw.id == tx.receipt_ward_id)
        .outerjoin(op, op.id == op_id_col)
        .where(and_(*filters))
    )
    stmt = base
    if cursor:
        cursor_dt, cursor_id = decode_cursor(cursor)
        # Row-value comparison keeps the (event time, id) index usable on deep pages.
        stmt = stmt.where(tuple_(event_col, tx.id) < tuple_(cursor_dt, parse_uuid(cursor_id, "cursor")))
    stmt = stmt.order_by(event_col.desc(), tx.id.desc()).limit(limit + 1)
    rows = (await db.execute(stmt)).all()

    next_cursor = None
    if len(rows) > limit:
        rows = rows[:limit]
        last_tx = rows[-1][0]
        last_at = last_tx.borrowed_at if is_dispatch else last_tx.returned_at
        next_cursor = encode_cursor(last_at, str(last_tx.id))

    balances = await cuff_crud.balances_for_transactions(db, [r[0].id for r in rows])
    links_to, links_from = await _correction_links(db, [r[0] for r in rows])
    items = []
    for t, eq, cat_name, ward_name, operator, receipt_ward_name in rows:
        at = t.borrowed_at if is_dispatch else t.returned_at
        bd, shift = business_date_and_shift(at)
        outcome = None
        if not is_dispatch:
            try:
                outcome = ReceiptOutcome(t.condition_on_return).value
            except ValueError:
                outcome = None
        items.append(
            MonitorEvent(
                id=t.id,
                kind=kind,
                event_at=at,
                business_date=bd,
                shift=shift.value,
                ward=MonitorWard(id=t.ward_id, name=ward_name),
                # D37: shown as "คืนจาก" only on receipt events, only when it differs.
                returned_from_ward=(
                    MonitorWard(id=t.receipt_ward_id, name=receipt_ward_name)
                    if not is_dispatch and t.receipt_ward_id is not None and t.receipt_ward_id != t.ward_id
                    else None
                ),
                operator=MonitorOperator(
                    id=operator.id if operator else None, full_name=operator.full_name if operator else None
                ),
                equipment=MonitorEquipment(
                    id=eq.id,
                    bcm_code=eq.bcm_code,
                    name=eq.equipment_name,
                    category=cat_name,
                    equipment_source=eq.equipment_source,
                ),
                receipt_outcome=outcome,
                # PR31 (D8) may add this column; read defensively.
                keyer_label=clean_label(t.dispatch_keyer_label if is_dispatch else t.receipt_keyer_label),
                close_reason=getattr(t, "close_reason", None),
                ward_contact_name=clean_label(t.dispatch_contact_name if is_dispatch else t.receipt_contact_name),
                has_hn=bool(t.has_hn),
                is_open=is_dispatch and t.status == TransactionStatus.OPEN,
                checklist_kind=t.checklist_kind,
                checks=t.dispatch_checks if is_dispatch else t.receipt_checks,
                voided=t.status == TransactionStatus.VOIDED,
                void_reason=t.void_reason if t.status == TransactionStatus.VOIDED else None,
                corrected_to=links_to.get(t.id),
                corrected_from=links_from.get(t.id),
                cuffs_outstanding=(
                    cuff_crud.outstanding_counts(balances[t.id]) if t.id in balances else None
                ),
            )
        )
    return MonitorEventsPage(items=items, next_cursor=next_cursor, total=total)


async def _correction_links(db: AsyncSession, txs: list[BorrowTransaction]):
    """Read-only D28 correction links for the page's rows (no new state)."""
    to_ids = {t.corrected_by_transaction_id for t in txs if t.corrected_by_transaction_id}
    on_screen = [t.id for t in txs]
    links_to: dict[uuid.UUID, MonitorCorrectionLink] = {}
    links_from: dict[uuid.UUID, MonitorCorrectionLink] = {}
    if to_ids:
        res = await db.execute(
            select(BorrowTransaction, Equipment)
            .join(Equipment, Equipment.id == BorrowTransaction.equipment_id)
            .where(BorrowTransaction.id.in_(to_ids))
        )
        targets = {r[0].id: r for r in res.all()}
        for t in txs:
            hit = targets.get(t.corrected_by_transaction_id) if t.corrected_by_transaction_id else None
            if hit is None:
                continue
            new_tx, new_eq = hit
            change = new_eq.id != t.equipment_id
            links_to[t.id] = MonitorCorrectionLink(
                type="change_device" if change else "switch_action",
                transaction_id=new_tx.id,
                equipment_id=new_eq.id,
                bcm_code=new_eq.bcm_code,
                # change device keeps the event kind (dispatch); switch action flips it.
                kind="dispatch" if change else "receipt",
            )
    if on_screen:
        res = await db.execute(
            select(BorrowTransaction, Equipment)
            .join(Equipment, Equipment.id == BorrowTransaction.equipment_id)
            .where(BorrowTransaction.corrected_by_transaction_id.in_(on_screen))
        )
        for old_tx, old_eq in res.all():
            new_tx_id = old_tx.corrected_by_transaction_id
            new_eq_id = next((t.equipment_id for t in txs if t.id == new_tx_id), None)
            change = new_eq_id is not None and old_eq.id != new_eq_id
            links_from[new_tx_id] = MonitorCorrectionLink(
                type="change_device" if change else "switch_action",
                transaction_id=old_tx.id,
                equipment_id=old_eq.id,
                bcm_code=old_eq.bcm_code,
                kind="dispatch",  # only a dispatch is ever voided with a link
            )
    return links_to, links_from
