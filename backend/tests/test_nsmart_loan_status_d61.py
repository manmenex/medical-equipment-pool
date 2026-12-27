"""D61: N Smart loan status per Pool device reported by the keying tool; display only. SQLite."""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.equipment import Equipment, EquipmentStatus
from app.models.export import NsmartLoanStatus
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio

POST = "/api/v1/export/nsmart-loan-status"
LIST = "/api/v1/equipment"


def _now():
    return datetime.now(timezone.utc)


def _dev(code, state="borrowed", **kw):
    return {"bcm_code": code, "state": state, **kw}


@pytest.fixture
async def ctx(client, seeded_users):
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)

    async def key(**scopes):
        r = await client.post("/api/v1/export-keys", headers=admin, json={"name": "k", **scopes})
        assert r.status_code == 201, r.text
        return {"X-API-Key": r.json()["key"]}

    return {
        "staff": await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF),
        "key": await key(scope_keying_report=True),
        "plain": await key(),
    }


async def _eq(db, n, status=EquipmentStatus.AVAILABLE_AT_POOL, **kw):
    eq = Equipment(equipment_name=f"Dev{n}", bcm_code=f"BCM-LS-{n}", asset_number=f"ALS-{n}", status=status, **kw)
    db.add(eq)
    await db.flush()
    return eq


async def test_auth_scope_and_validation(client, ctx):
    body = {"read_at": _now().isoformat(), "devices": [_dev("A1")]}
    assert (await client.post(POST, json=body)).status_code == 401
    assert (await client.post(POST, headers=ctx["plain"], json=body)).status_code == 403
    bad = [
        {**body, "extra": 1},
        {**body, "devices": [_dev("A1", hn="1234567")]},
        {**body, "devices": [_dev("A1", state="lost")]},
        {**body, "devices": [_dev("")]},
        {**body, "read_at": "2026-12-06T10:00:00"},
        {**body, "devices": [_dev(f"C{i}") for i in range(2001)]},
    ]
    for b in bad:
        assert (await client.post(POST, headers=ctx["key"], json=b)).status_code == 422, b
    r = await client.post(POST, headers=ctx["key"], json=body)
    assert r.status_code == 200 and r.json() == {"accepted": 0, "rejected": 1}


async def test_upsert_latest_unknown_and_demo_rejected(client, ctx, db_session):
    a = await _eq(db_session, 1)
    demo = await _eq(db_session, 2, equipment_source="demo", owner_company="X")
    await db_session.commit()
    t0 = _now()
    r = await client.post(POST, headers=ctx["key"], json={"read_at": t0.isoformat(), "devices": [
        _dev(" bcm-ls-1 ", slip_no="S1", department="Ward 5"), _dev("BCM-LS-2"), _dev("NOPE")]})
    assert r.json() == {"accepted": 1, "rejected": 2}
    r = await client.post(POST, headers=ctx["key"], json={"read_at": (t0 + timedelta(minutes=5)).isoformat(),
                                                          "devices": [_dev("BCM-LS-1", "returned", slip_no="S9")]})
    assert r.json() == {"accepted": 1, "rejected": 0}
    # an older report does not overwrite the newer one
    await client.post(POST, headers=ctx["key"], json={"read_at": (t0 - timedelta(hours=1)).isoformat(),
                                                      "devices": [_dev("BCM-LS-1", slip_no="OLD")]})
    rows = (await db_session.execute(select(NsmartLoanStatus))).scalars().all()
    assert len(rows) == 1 and rows[0].equipment_id == a.id
    assert (rows[0].state, rows[0].slip_no, rows[0].department) == ("returned", None, None)
    assert demo.id not in {x.equipment_id for x in rows}


async def test_list_shows_loan_and_mismatch_filter_and_state_unchanged(client, ctx, db_session):
    a = await _eq(db_session, 1, EquipmentStatus.AVAILABLE_AT_POOL)   # N Smart borrowed -> mismatch
    b = await _eq(db_session, 2, EquipmentStatus.ISSUED_TO_WARD)      # N Smart returned -> mismatch
    c = await _eq(db_session, 3, EquipmentStatus.AVAILABLE_AT_POOL)   # returned -> ok
    d = await _eq(db_session, 4, EquipmentStatus.ISSUED_TO_WARD)      # borrowed -> ok
    e = await _eq(db_session, 5, EquipmentStatus.AVAILABLE_AT_POOL)   # never reported
    await db_session.commit()
    await client.post(POST, headers=ctx["key"], json={"read_at": _now().isoformat(), "devices": [
        _dev("BCM-LS-1", slip_no="S1", department="W5"), _dev("BCM-LS-2", "returned"),
        _dev("BCM-LS-3", "returned"), _dev("BCM-LS-4")]})
    items = {i["bcm_code"]: i for i in (await client.get(LIST, headers=ctx["staff"], params={"limit": 50})).json()["items"]}
    assert items["BCM-LS-1"]["nsmart_loan"]["state"] == "borrowed"
    assert items["BCM-LS-1"]["nsmart_loan"]["slip_no"] == "S1"
    assert items["BCM-LS-1"]["nsmart_loan"]["department"] == "W5"
    assert items["BCM-LS-5"]["nsmart_loan"] is None
    r = await client.get(LIST, headers=ctx["staff"], params={"nsmart_mismatch": "true"})
    assert {i["bcm_code"] for i in r.json()["items"]} == {"BCM-LS-1", "BCM-LS-2"}
    assert r.json()["total"] == 2
    for eq, st in ((a, EquipmentStatus.AVAILABLE_AT_POOL), (b, EquipmentStatus.ISSUED_TO_WARD),
                   (c, EquipmentStatus.AVAILABLE_AT_POOL), (d, EquipmentStatus.ISSUED_TO_WARD)):
        await db_session.refresh(eq)
        assert eq.status == st


async def test_device_missing_from_newer_snapshot_is_unknown_with_last_seen(client, ctx, db_session):
    await _eq(db_session, 1, EquipmentStatus.AVAILABLE_AT_POOL)
    await _eq(db_session, 2, EquipmentStatus.AVAILABLE_AT_POOL)
    await db_session.commit()
    t1 = _now() - timedelta(minutes=30)
    t2 = _now()
    await client.post(POST, headers=ctx["key"], json={"read_at": t1.isoformat(), "devices": [_dev("BCM-LS-1"), _dev("BCM-LS-2")]})
    await client.post(POST, headers=ctx["key"], json={"read_at": t2.isoformat(), "devices": [_dev("BCM-LS-2")]})
    items = {i["bcm_code"]: i for i in (await client.get(LIST, headers=ctx["staff"], params={"limit": 50})).json()["items"]}
    stale = items["BCM-LS-1"]["nsmart_loan"]
    assert stale["current"] is False and stale["state"] is None and stale["read_at"].startswith(t1.strftime("%Y-%m-%dT%H:%M"))
    assert items["BCM-LS-2"]["nsmart_loan"]["current"] is True
    r = await client.get(LIST, headers=ctx["staff"], params={"nsmart_mismatch": "true"})
    assert [i["bcm_code"] for i in r.json()["items"]] == ["BCM-LS-2"] and r.json()["total"] == 1
