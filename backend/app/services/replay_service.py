"""Pressing "confirm" again after the answer to a save was lost (Owner 2026-12-22).

The first request may have committed although the client never saw the reply. These
read-only checks tell "that is my own save, repeated" from a real conflict, so a repeat
is answered with the stored transaction and writes nothing.

A repeat must come from the same operator and carry the same content. Changed content is
never reported as saved: the caller keeps its ordinary conflict error.
"""
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from app.core.hn_crypto import HnUnavailableError, decrypt_hn
from app.crud import transaction as transaction_crud
from app.models.client_operation import OP_STATUS_APPLIED, OP_TYPE_RECEIPT, ClientOperation
from app.models.transaction import CLOSE_REASON_REDISPATCH, BorrowTransaction, ReceiptOutcome, TransactionStatus
from app.schemas.checklist import CryoCuffChecks, CuffCounts, StandardChecks
from app.services import cuff_service
from app.services.borrow_service import _split_return_note

Checks = StandardChecks | CryoCuffChecks | None


def _same_text(a: str | None, b: str | None) -> bool:
    return (a or "").strip() == (b or "").strip()


def _dump(checks: Checks) -> dict | None:
    return checks.model_dump(mode="json") if checks is not None else None


async def find_saved_dispatch(
    db: AsyncSession,
    *,
    client_id: uuid.UUID | None,
    user_id: uuid.UUID,
    equipment_id: str,
    ward_id: str,
    ward_contact_name: str | None,
    notes: str | None,
    checks: Checks,
    hn: str | None,
) -> BorrowTransaction | None:
    """The dispatch already saved under this client-made id, if it is the same one."""
    if client_id is None:
        return None
    tx = (
        await db.execute(
            select(BorrowTransaction)
            .options(undefer(BorrowTransaction.hn_ciphertext))
            .where(BorrowTransaction.id == client_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if tx is None or tx.status == TransactionStatus.VOIDED:
        return None
    if tx.borrower_user_id != user_id or str(tx.equipment_id) != str(equipment_id) or str(tx.ward_id) != str(ward_id):
        return None
    # The dispatch part only: a later receipt appends its own note to the same column.
    if not _same_text(tx.dispatch_contact_name, ward_contact_name) or not _same_text(_split_return_note(tx.notes)[0], notes):
        return None
    if tx.dispatch_checks != _dump(checks):
        return None
    if bool(hn) != (tx.hn_ciphertext is not None):
        return None
    if hn:
        try:
            if decrypt_hn(tx.hn_ciphertext) != hn:
                return None
        except HnUnavailableError:
            return None
    return tx


async def find_saved_receipt(
    db: AsyncSession,
    *,
    transaction_id: uuid.UUID | None,
    user_id: uuid.UUID,
    receipt_outcome: ReceiptOutcome,
    receipt_ward_id: uuid.UUID | None,
    ward_contact_name: str | None,
    notes: str | None,
    checks: Checks,
    cuffs_returned: CuffCounts | None,
    defect_reason: str | None,
    online_only: bool = False,
) -> BorrowTransaction | None:
    """The transaction, if this operator already received it with the same content.

    ``online_only`` (sync layer): a receipt applied from another queued operation is a
    second entry, not a repeat of this one, and stays a conflict for review."""
    if transaction_id is None:
        return None
    tx = await transaction_crud.get_by_id(db, transaction_id)
    if tx is None or tx.status != TransactionStatus.CLOSED or tx.close_reason == CLOSE_REASON_REDISPATCH:
        return None
    if tx.received_by_user_id != user_id or tx.receipt_outcome != receipt_outcome:
        return None
    if tx.receipt_ward_id != receipt_ward_id or not _same_text(tx.receipt_contact_name, ward_contact_name):
        return None
    if not _same_text(tx.defect_reason, defect_reason) or not _same_text(_split_return_note(tx.notes)[1], notes):
        return None
    if isinstance(checks, CryoCuffChecks):
        # The stored checklist carries the counts actually applied (return_equipment).
        checks = checks.model_copy(update={"cuffs": cuff_service.resolve_returned(checks, cuffs_returned)})
    if tx.receipt_checks != _dump(checks):
        return None
    if online_only:
        other = await db.execute(
            select(ClientOperation.op_id)
            .where(
                ClientOperation.transaction_id == tx.id,
                ClientOperation.op_type == OP_TYPE_RECEIPT,
                ClientOperation.status == OP_STATUS_APPLIED,
            )
            .limit(1)
        )
        if other.scalar_one_or_none() is not None:
            return None
    return tx
