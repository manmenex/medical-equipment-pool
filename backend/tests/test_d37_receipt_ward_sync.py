"""D37: an offline-queued receipt carrying the returning ward is stored on replay."""
import pytest
from sqlalchemy import select

from app.models.export import ExportEvent
from app.models.transaction import BorrowTransaction
from tests.conftest import create_ward as _create_ward
from tests.test_pr25e_b2_sync_ops import (  # noqa: F401
    _send,
    ctx,
    dispatch_op,
    receipt_op,
)

pytestmark = pytest.mark.asyncio


async def test_offline_receipt_replay_stores_receipt_ward(client, ctx, db_session):
    other = await _create_ward(client, ctx["admin"], "W-D37", "Ward D37")
    d = dispatch_op(ctx["staff_id"], ctx["eq"], ctx["ward"])
    r = receipt_op(ctx["staff_id"], d["op_id"])
    r["receipt"]["ward_id"] = other
    res = await _send(client, ctx["staff"], d, r)
    assert [x["result"] for x in res] == ["applied", "applied"]
    tx = (await db_session.execute(select(BorrowTransaction))).scalar_one()
    assert str(tx.ward_id) == ctx["ward"] and str(tx.receipt_ward_id) == other
    # Replaying the same op is a duplicate (additive key keeps the payload hash stable).
    assert (await _send(client, ctx["staff"], r))[0]["result"] == "duplicate"
    assert len((await db_session.execute(select(ExportEvent))).scalars().all()) == 2


async def test_offline_receipt_without_ward_unchanged(client, ctx, db_session):
    d = dispatch_op(ctx["staff_id"], ctx["eq"], ctx["ward"])
    r = receipt_op(ctx["staff_id"], d["op_id"])
    await _send(client, ctx["staff"], d, r)
    tx = (await db_session.execute(select(BorrowTransaction))).scalar_one()
    assert tx.receipt_ward_id is None


async def test_offline_receipt_unknown_ward_is_rejected_not_applied(client, ctx, db_session):
    import uuid

    d = dispatch_op(ctx["staff_id"], ctx["eq"], ctx["ward"])
    r = receipt_op(ctx["staff_id"], d["op_id"])
    r["receipt"]["ward_id"] = str(uuid.uuid4())
    res = await _send(client, ctx["staff"], d, r)
    assert res[0]["result"] == "applied" and res[1]["result"] != "applied"
    tx = (await db_session.execute(select(BorrowTransaction))).scalar_one()
    assert tx.status.value == "open" and tx.receipt_ward_id is None
