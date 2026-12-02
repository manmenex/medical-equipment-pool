"""Owner Governance 2026-12-02 (D33): a ward correction on a dispatch whose
event is already visible emits a compensating correction plus a new dispatch
event. SQLite."""
import pytest
from sqlalchemy import func, select, update

from app.models.equipment import Equipment
from app.models.export import ExportEvent
from tests.test_export_corrections import (  # noqa: F401
    HN,
    _act,
    _age_all,
    _dispatch,
    _events,
    _key,
    _receive,
    _listener_client,
    ctx,
    hn_listener,
)

pytestmark = pytest.mark.asyncio


async def _correct(client, ctx, tx_id, ward):
    r = await client.post(
        f"/api/v1/transactions/{tx_id}/correct-ward",
        headers=ctx["admin"],
        json={"ward_id": ctx[ward], "reason": "wrong ward"},
    )
    assert r.status_code == 200, r.text


def _shape(evs):
    return [(e["event_type"], e["correction"]) for e in evs]


async def test_visible_original_gives_correction_plus_new_dispatch(client, ctx, db_session, hn_listener):
    _, key = await _key(client, ctx["admin"], scope_hn=True)
    tx = await _dispatch(client, ctx, hn=HN)
    await _age_all(db_session)
    async with _listener_client() as hc:
        [orig] = await _events(client, key, hc)
        await _correct(client, ctx, tx["id"], "ward_b")
        await _age_all(db_session)
        evs = await _events(client, key, hc)
        base = await _events(client, key)
    assert _shape(evs) == [("dispatch", False), ("receipt", True), ("dispatch", False)]
    _, corr, new = evs
    assert corr["corrects_event_id"] == orig["event_id"] and corr.get("hn") is None
    assert new["event_id"] != orig["event_id"] and new["corrects_event_id"] is None
    assert new["event_time"] == orig["event_time"]
    assert new["ward"]["id"] == ctx["ward_b"] and new["hn"] == HN
    assert all(e.get("hn") is None for e in base) and HN not in str(base)


async def test_hidden_original_emits_nothing(client, ctx, db_session):
    _, key = await _key(client, ctx["admin"])
    tx = await _dispatch(client, ctx)
    await _correct(client, ctx, tx["id"], "ward_b")
    await _age_all(db_session)
    evs = await _events(client, key)
    assert _shape(evs) == [("dispatch", False)] and evs[0]["ward"]["id"] == ctx["ward_b"]


async def test_second_change_compensates_latest_dispatch(client, ctx, db_session):
    _, key = await _key(client, ctx["admin"])
    tx = await _dispatch(client, ctx)
    await _age_all(db_session)
    await _correct(client, ctx, tx["id"], "ward_b")
    await _age_all(db_session)
    await _correct(client, ctx, tx["id"], "ward_a")
    await _age_all(db_session)
    evs = await _events(client, key)
    assert _shape(evs) == [
        ("dispatch", False),
        ("receipt", True),
        ("dispatch", False),
        ("receipt", True),
        ("dispatch", False),
    ]
    assert evs[1]["corrects_event_id"] == evs[0]["event_id"]
    assert evs[3]["corrects_event_id"] == evs[2]["event_id"]


async def test_voided_transaction_unchanged(client, ctx, db_session):
    _, key = await _key(client, ctx["admin"])
    tx = await _dispatch(client, ctx)
    await _age_all(db_session)
    await _act(client, ctx, tx["id"], "void", {"reason": "oops"})
    n = len(await _events(client, key))
    await _correct(client, ctx, tx["id"], "ward_b")
    assert len(await _events(client, key)) == n


async def test_demo_equipment_excluded(client, ctx, db_session):
    _, key = await _key(client, ctx["admin"])
    tx = await _dispatch(client, ctx)
    await _age_all(db_session)
    await db_session.execute(update(Equipment).values(equipment_source="demo"))
    await db_session.commit()
    await _correct(client, ctx, tx["id"], "ward_b")
    assert await _events(client, key) == []  # demo/loan stays excluded from the API
    count = (await db_session.execute(select(func.count()).select_from(ExportEvent))).scalar_one()
    assert count == 1  # the original dispatch only; no new rows


async def test_closed_visible_receipt_reemits_receipt(client, ctx, db_session):
    _, key = await _key(client, ctx["admin"])
    tx = await _dispatch(client, ctx)
    await _receive(client, ctx, tx["id"])
    await _age_all(db_session)
    await _correct(client, ctx, tx["id"], "ward_b")
    await _age_all(db_session)
    evs = await _events(client, key)
    assert _shape(evs) == [
        ("dispatch", False),
        ("receipt", False),
        ("receipt", True),
        ("dispatch", False),
        ("receipt", False),
    ]
    assert evs[2]["corrects_event_id"] == evs[0]["event_id"]  # old receipt is not compensated
    assert evs[4]["event_time"] == evs[1]["event_time"] and evs[4]["ward"]["id"] == ctx["ward_b"]
    assert evs[4].get("hn") is None


async def test_closed_hidden_receipt_gets_no_extra_receipt(client, ctx, db_session):
    _, key = await _key(client, ctx["admin"])
    tx = await _dispatch(client, ctx)
    await _age_all(db_session)  # dispatch visible
    await _receive(client, ctx, tx["id"])  # receipt inside its hold-back
    await _correct(client, ctx, tx["id"], "ward_b")
    await _age_all(db_session)
    evs = await _events(client, key)
    assert sorted(_shape(evs)) == sorted(
        [("dispatch", False), ("receipt", True), ("dispatch", False), ("receipt", False)]
    )
    assert [e for e in evs if e["event_type"] == "receipt" and not e["correction"]].__len__() == 1
