"""Add a device to an open dispatch job, and move a whole open job to another
ward (D28/D33: existing dispatch service and the audited ward correction,
applied per open item, atomically). SQLite."""
import uuid

import pytest
from sqlalchemy import func, select

from app.models.audit import AuditLog
from app.models.equipment import Equipment
from app.models.transaction import BorrowTransaction
from tests.test_export_corrections import (  # noqa: F401
    _age_all,
    _dispatch,
    _events,
    _key,
    _receive,
    ctx,
)

pytestmark = pytest.mark.asyncio

ADD = "/api/v1/transactions/jobs/add-device"
MOVE = "/api/v1/transactions/jobs/move-ward"


async def _add(client, ctx, ref, eq, who="staff"):
    return await client.post(ADD, headers=ctx[who], json={"reference_transaction_id": ref, "equipment_id": eq})


async def _move(client, ctx, ids, ward="ward_b", who="staff", reason="wrong ward"):
    return await client.post(
        MOVE, headers=ctx[who], json={"transaction_ids": ids, "ward_id": ctx.get(ward, ward), "reason": reason}
    )


async def test_add_device_dispatches_to_same_ward_and_exports_dispatch_event(client, ctx, db_session):
    _, key = await _key(client, ctx["admin"])
    ref = await _dispatch(client, ctx, eq="eq1")
    r = await _add(client, ctx, ref["id"], ctx["eq2"])
    assert r.status_code == 200, r.text
    new = r.json()
    assert new["id"] != ref["id"] and new["status"] == "open"
    assert new["ward_id"] == ctx["ward_a"] and new["equipment"]["id"] == ctx["eq2"]
    assert (await db_session.get(Equipment, uuid.UUID(ctx["eq2"]))).status.value == "issued_to_ward"
    await _age_all(db_session)
    evs = await _events(client, key)
    assert [(e["event_type"], e["correction"]) for e in evs] == [("dispatch", False), ("dispatch", False)]
    assert evs[1]["equipment"]["id"] == ctx["eq2"] and evs[1]["ward"]["id"] == ctx["ward_a"]


async def test_add_device_rejects_unavailable_device(client, ctx, db_session):
    ref = await _dispatch(client, ctx, eq="eq1")
    await _dispatch(client, ctx, eq="eq2")  # eq2 already out
    r = await _add(client, ctx, ref["id"], ctx["eq2"])
    assert r.status_code == 409, r.text
    n = (
        await db_session.execute(
            select(func.count()).select_from(BorrowTransaction).where(BorrowTransaction.equipment_id == uuid.UUID(ctx["eq2"]))
        )
    ).scalar_one()
    assert n == 1  # not re-dispatched (D8 re-dispatch is not offered here)


async def test_add_device_rejects_closed_job_and_unknown_refs(client, ctx):
    ref = await _dispatch(client, ctx, eq="eq1")
    await _receive(client, ctx, ref["id"])
    r = await _add(client, ctx, ref["id"], ctx["eq2"])
    assert r.status_code == 409, r.text
    assert (await _add(client, ctx, str(uuid.uuid4()), ctx["eq2"])).status_code == 404
    live = await _dispatch(client, ctx, eq="eq1")
    assert (await _add(client, ctx, live["id"], str(uuid.uuid4()))).status_code == 404


async def test_add_device_requires_login(client, ctx):
    ref = await _dispatch(client, ctx, eq="eq1")
    r = await client.post(ADD, json={"reference_transaction_id": ref["id"], "equipment_id": ctx["eq2"]})
    assert r.status_code in (401, 403)


async def test_move_job_ward_moves_all_open_items_audited_with_d33_events(client, ctx, db_session):
    _, key = await _key(client, ctx["admin"])
    a = await _dispatch(client, ctx, eq="eq1")
    b = await _dispatch(client, ctx, eq="eq2")
    await _age_all(db_session)
    r = await _move(client, ctx, [a["id"], b["id"]])
    assert r.status_code == 200, r.text
    assert len(r.json()) == 2 and {t["ward_id"] for t in r.json()} == {ctx["ward_b"]}
    audits = (
        (await db_session.execute(select(AuditLog).where(AuditLog.action == "ward_correction"))).scalars().all()
    )
    assert len(audits) == 2 and {x.after_data["reason"] for x in audits} == {"wrong ward"}
    await _age_all(db_session)
    evs = await _events(client, key)
    assert sorted((e["event_type"], e["correction"]) for e in evs) == sorted(
        [("dispatch", False)] * 4 + [("receipt", True)] * 2
    )
    new = [e for e in evs if e["event_type"] == "dispatch" and e["ward"]["id"] == ctx["ward_b"]]
    assert len(new) == 4  # ward is read at serve time: the originals now show ward_b too


async def test_move_job_ward_is_atomic_when_an_item_is_closed(client, ctx, db_session):
    a = await _dispatch(client, ctx, eq="eq1")
    b = await _dispatch(client, ctx, eq="eq2")
    await _receive(client, ctx, b["id"])
    r = await _move(client, ctx, [a["id"], b["id"]])
    assert r.status_code == 409, r.text
    db_session.expire_all()
    assert (await db_session.get(BorrowTransaction, uuid.UUID(a["id"]))).ward_id == uuid.UUID(ctx["ward_a"])
    count = (
        await db_session.execute(select(func.count()).select_from(AuditLog).where(AuditLog.action == "ward_correction"))
    ).scalar_one()
    assert count == 0
    assert (await _move(client, ctx, [a["id"]])).status_code == 200  # open item alone moves


async def test_move_job_ward_unknown_ward_changes_nothing(client, ctx, db_session):
    a = await _dispatch(client, ctx, eq="eq1")
    r = await _move(client, ctx, [a["id"]], ward=str(uuid.uuid4()))
    assert r.status_code == 400, r.text
    db_session.expire_all()
    assert (await db_session.get(BorrowTransaction, uuid.UUID(a["id"]))).ward_id == uuid.UUID(ctx["ward_a"])


async def test_move_job_ward_noop_item_rolls_back_all(client, ctx, db_session):
    a = await _dispatch(client, ctx, eq="eq1")
    b = await _dispatch(client, ctx, eq="eq2")
    assert (await _move(client, ctx, [b["id"]])).status_code == 200  # b -> ward_b
    r = await _move(client, ctx, [a["id"], b["id"]])  # b already in ward_b
    assert r.status_code == 409, r.text
    db_session.expire_all()
    assert (await db_session.get(BorrowTransaction, uuid.UUID(a["id"]))).ward_id == uuid.UUID(ctx["ward_a"])


async def test_move_job_ward_validation_and_roles(client, ctx):
    a = await _dispatch(client, ctx, eq="eq1")
    assert (await _move(client, ctx, [])).status_code == 422
    assert (await _move(client, ctx, [a["id"]], reason="   ")).status_code == 422
    assert (await _move(client, ctx, [str(uuid.uuid4())])).status_code == 404
    r = await client.post(MOVE, json={"transaction_ids": [a["id"]], "ward_id": ctx["ward_b"], "reason": "x"})
    assert r.status_code in (401, 403)
