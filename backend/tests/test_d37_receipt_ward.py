"""Owner Governance 2026-12-06 (D37): the ward chosen at return is stored as
``receipt_ward_id`` and used for the export receipt event; the dispatch ward is
unchanged and this is not transfer tracking. SQLite."""
import uuid

import pytest
from sqlalchemy import select

from app.models.transaction import BorrowTransaction
from tests.conftest import create_ward as _create_ward
from tests.test_export_corrections import (  # noqa: F401
    HN,
    _age_all,
    _dispatch,
    _events,
    _key,
    ctx,
    hn_listener,
)

pytestmark = pytest.mark.asyncio


async def _return(client, ctx, tx_id, **body):
    return await client.post(
        f"/api/v1/return/{tx_id}", headers=ctx["staff"], json={"receipt_outcome": "usable", **body}
    )


async def _row(db_session, tx_id) -> BorrowTransaction:
    db_session.expire_all()
    return (await db_session.execute(select(BorrowTransaction).where(BorrowTransaction.id == uuid.UUID(tx_id)))).scalar_one()


async def test_receipt_stores_returning_ward_and_keeps_dispatch_ward(client, ctx, db_session):
    tx = await _dispatch(client, ctx)  # dispatched to ward_a
    r = await _return(client, ctx, tx["id"], ward_id=ctx["ward_b"])
    assert r.status_code == 200, r.text
    assert r.json()["ward_id"] == ctx["ward_a"] and r.json()["receipt_ward_id"] == ctx["ward_b"]
    row = await _row(db_session, tx["id"])
    assert str(row.ward_id) == ctx["ward_a"] and str(row.receipt_ward_id) == ctx["ward_b"]


async def test_receipt_without_ward_leaves_null(client, ctx, db_session):
    tx = await _dispatch(client, ctx)
    r = await _return(client, ctx, tx["id"])
    assert r.status_code == 200 and r.json()["receipt_ward_id"] is None
    assert (await _row(db_session, tx["id"])).receipt_ward_id is None


async def test_unknown_ward_rejected_nothing_written(client, ctx, db_session):
    tx = await _dispatch(client, ctx)
    r = await _return(client, ctx, tx["id"], ward_id=str(uuid.uuid4()))
    assert r.status_code == 400 and r.json()["code"] == "INVALID_INPUT"
    assert (await _return(client, ctx, tx["id"], ward_id="not-a-uuid")).status_code == 422
    row = await _row(db_session, tx["id"])
    assert row.status.value == "open" and row.receipt_ward_id is None


async def test_export_receipt_uses_returning_ward_dispatch_unchanged(client, ctx, db_session):
    _, key = await _key(client, ctx["admin"])
    tx = await _dispatch(client, ctx)
    assert (await _return(client, ctx, tx["id"], ward_id=ctx["ward_b"])).status_code == 200
    await _age_all(db_session)
    disp, rec = await _events(client, key)
    assert disp["event_type"] == "dispatch" and disp["ward"]["id"] == ctx["ward_a"]
    assert rec["event_type"] == "receipt" and rec["ward"]["id"] == ctx["ward_b"]
    assert rec["ward"]["name"] == "Ward B"


async def test_export_receipt_falls_back_to_dispatch_ward(client, ctx, db_session):
    _, key = await _key(client, ctx["admin"])
    tx = await _dispatch(client, ctx)
    assert (await _return(client, ctx, tx["id"])).status_code == 200
    await _age_all(db_session)
    _, rec = await _events(client, key)
    assert rec["ward"]["id"] == ctx["ward_a"]


async def test_batch_receipt_stores_ward_and_exports_it(client, ctx, db_session):
    _, key = await _key(client, ctx["admin"])
    t1 = await _dispatch(client, ctx, "eq1")
    t2 = await _dispatch(client, ctx, "eq2")
    r = await client.post(
        "/api/v1/transactions/receipt-batch",
        headers=ctx["staff"],
        json={
            "ward_id": ctx["ward_b"],
            "items": [{"transaction_id": t1["id"], "receipt_outcome": "usable"}, {"transaction_id": t2["id"], "receipt_outcome": "usable"}],
        },
    )
    assert r.status_code == 200 and r.json()["succeeded"] == 2, r.text
    for t in (t1, t2):
        row = await _row(db_session, t["id"])
        assert str(row.ward_id) == ctx["ward_a"] and str(row.receipt_ward_id) == ctx["ward_b"]
    await _age_all(db_session)
    receipts = [e for e in await _events(client, key) if e["event_type"] == "receipt"]
    assert len(receipts) == 2 and all(e["ward"]["id"] == ctx["ward_b"] for e in receipts)


async def test_batch_unknown_ward_rejected_before_any_item(client, ctx, db_session):
    t1 = await _dispatch(client, ctx)
    r = await client.post(
        "/api/v1/transactions/receipt-batch",
        headers=ctx["staff"],
        json={"ward_id": str(uuid.uuid4()), "items": [{"transaction_id": t1["id"], "receipt_outcome": "usable"}]},
    )
    assert r.status_code == 400 and r.json()["code"] == "INVALID_INPUT"
    assert (await _row(db_session, t1["id"])).status.value == "open"


async def test_monitor_shows_returned_from_only_when_different(client, ctx):
    t1 = await _dispatch(client, ctx, "eq1")
    t2 = await _dispatch(client, ctx, "eq2")
    await _return(client, ctx, t1["id"], ward_id=ctx["ward_b"])
    await _return(client, ctx, t2["id"], ward_id=ctx["ward_a"])  # same as dispatch ward
    r = await client.get("/api/v1/monitor/events", headers=ctx["staff"], params={"kind": "receipt"})
    assert r.status_code == 200, r.text
    by_id = {e["id"]: e for e in r.json()["items"]}
    assert by_id[t1["id"]]["ward"]["id"] == ctx["ward_a"]
    assert by_id[t1["id"]]["returned_from_ward"]["id"] == ctx["ward_b"]
    assert by_id[t1["id"]]["returned_from_ward"]["name"] == "Ward B"
    assert by_id[t2["id"]]["returned_from_ward"] is None
    d = await client.get("/api/v1/monitor/events", headers=ctx["staff"], params={"kind": "dispatch"})
    assert all(e["returned_from_ward"] is None for e in d.json()["items"])


async def test_void_receipt_clears_receipt_ward(client, ctx, db_session):
    tx = await _dispatch(client, ctx)
    await _return(client, ctx, tx["id"], ward_id=ctx["ward_b"])
    r = await client.post(f"/api/v1/transactions/{tx['id']}/void", headers=ctx["admin"], json={"reason": "oops"})
    assert r.status_code == 200, r.text
    assert (await _row(db_session, tx["id"])).receipt_ward_id is None


async def test_change_device_on_receipt_keeps_receipt_ward_and_export(client, ctx, db_session):
    _, key = await _key(client, ctx["admin"])
    t1 = await _dispatch(client, ctx, "eq1")
    t2 = await _dispatch(client, ctx, "eq2")
    assert (await _return(client, ctx, t1["id"], ward_id=ctx["ward_b"])).status_code == 200
    r = await client.post(
        f"/api/v1/transactions/{t1['id']}/change-device",
        headers=ctx["staff"],
        json={"reason": "wrong pump", "equipment_id": ctx["eq2"]},
    )
    assert r.status_code == 200, r.text
    new = await _row(db_session, r.json()["new_transaction"]["id"])
    assert str(new.id) == t2["id"] and str(new.ward_id) == ctx["ward_a"] and str(new.receipt_ward_id) == ctx["ward_b"]
    await _age_all(db_session)
    evs = [e for e in await _events(client, key) if e["transaction_id"] == t2["id"] and e["event_type"] == "receipt" and not e["correction"]]
    assert evs and evs[-1]["ward"]["id"] == ctx["ward_b"]


async def test_switch_action_dispatch_to_receipt_sets_receipt_ward_to_mistaken_dispatch_ward(client, ctx, db_session):
    first = await _dispatch(client, ctx, "eq1")  # ward_a
    wrong = await client.post(
        "/api/v1/borrow",
        headers=ctx["staff"],
        json={"equipment_id": ctx["eq1"], "ward_id": ctx["ward_b"], "dispatch_type": "on_demand", "acknowledge_status_warning": True},
    )
    assert wrong.status_code == 201, wrong.text
    r = await client.post(
        f"/api/v1/transactions/{wrong.json()['id']}/switch-action", headers=ctx["staff"], json={"reason": "was a return"}
    )
    assert r.status_code == 200, r.text
    row = await _row(db_session, first["id"])
    assert str(row.ward_id) == ctx["ward_a"] and str(row.receipt_ward_id) == ctx["ward_b"]
