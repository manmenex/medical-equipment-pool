"""Caller's own latest job in the current shift (Owner 2026-12-21).

Read-only helper for the "งานล่าสุด" one-tap bar on the Borrow / Return pages.
Returns ward + contact name + time only: no HN, no devices.
"""
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import EQUIPMENT_POOL_OPERATION_ROLES, require_roles
from app.core.reporting_time import business_date_and_shift, business_date_and_shift_sql
from app.db.session import get_db
from app.models.equipment import Equipment
from app.models.master_data import Ward
from app.models.transaction import BorrowTransaction, TransactionStatus

router = APIRouter(prefix="/me", tags=["me"])


def _now() -> datetime:
    return datetime.now(timezone.utc)


class LatestJob(BaseModel):
    ward_id: str
    ward_name: str
    contact_name: str | None
    at: datetime


@router.get("/latest-job", response_model=LatestJob | None)
async def latest_job(
    kind: Literal["dispatch", "receipt"],
    db: AsyncSession = Depends(get_db),
    user=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    tx = BorrowTransaction
    now = _now()
    cur_bd, cur_sh = business_date_and_shift(now)
    if kind == "dispatch":
        ward, ts, actor, contact = tx.ward_id, tx.borrowed_at, tx.borrower_user_id, tx.dispatch_contact_name
    else:
        ward, ts, actor, contact = func.coalesce(tx.receipt_ward_id, tx.ward_id), tx.returned_at, tx.received_by_user_id, tx.receipt_contact_name
    bd, sh = business_date_and_shift_sql(ts)
    row = (
        await db.execute(
            select(ward.label("ward_id"), ts.label("ts"), contact.label("contact"))
            .join(Equipment, Equipment.id == tx.equipment_id)
            .where(
                actor == user.id,
                ts.is_not(None),
                ts >= now - timedelta(days=2),
                tx.status != TransactionStatus.VOIDED,
                Equipment.deleted_at.is_(None),
                ward.is_not(None),
                bd == cur_bd,
                sh == cur_sh.value,
            )
            .order_by(ts.desc())
            .limit(1)
        )
    ).first()
    if row is None:
        return None
    w = (await db.execute(select(Ward).where(Ward.id == row.ward_id))).scalar_one_or_none()
    if w is None:
        return None
    at = row.ts if row.ts.tzinfo else row.ts.replace(tzinfo=timezone.utc)
    return LatestJob(ward_id=str(w.id), ward_name=w.name, contact_name=row.contact, at=at)
