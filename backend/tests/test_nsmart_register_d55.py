"""D55 (PM/CAL PR1): hospital-wide register upserted by the N Smart connector worker. SQLite."""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.equipment import Equipment, EquipmentStatus
from app.models.export import ExportApiKey
from app.models.nsmart_register import NsmartDevice
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio

POST = "/api/v1/export/nsmart-devices"
GET = "/api/v1/nsmart-devices"


def _now():
    return datetime.now(timezone.utc)


def _body(*items, at=None):
    return {"synced_at": (at or _now()).isoformat(), "items": list(items)}


def _dev(code, **kw):
    return {"bcm_code": code, **kw}


@pytest.fixture
async def ctx(client, seeded_users):
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)

    async def key(**scopes):
        r = await client.post("/api/v1/export-keys", headers=admin, json={"name": "k", **scopes})
        assert r.status_code == 201, r.text
        return {"X-API-Key": r.json()["key"]}

    return {
        "admin": admin,
        "staff": await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF),
        "ro": await _auth_headers(client, ROLE_READ_ONLY),
        "key": await key(scope_nsmart_sync=True),
        "keying": await key(scope_keying_report=True),
        "plain": await key(),
    }


async def test_key_scope_is_listed_and_stored(client, ctx, db_session):
    keys = (await client.get("/api/v1/export-keys", headers=ctx["admin"])).json()
    assert sorted(k["scope_nsmart_sync"] for k in keys) == [False, False, True]
    rows = (await db_session.execute(select(ExportApiKey))).scalars().all()
    assert sum(r.scope_nsmart_sync for r in rows) == 1


async def test_auth_scope_and_validation(client, ctx):
    body = _body(_dev("A1"))
    assert (await client.post(POST, json=body)).status_code == 401
    assert (await client.post(POST, headers=ctx["admin"], json=body)).status_code == 401  # human token
    assert (await client.post(POST, headers=ctx["plain"], json=body)).status_code == 403
    assert (await client.post(POST, headers=ctx["keying"], json=body)).status_code == 403  # other scope
    bad = [
        {**body, "extra": 1},
        _body(_dev("A1", hn="1234567")),
        _body(_dev("")),
        _body(_dev("A1", equipment_name="x" * 256)),
        {**body, "synced_at": "2026-12-14T10:00:00"},  # naive rejected
        _body(*[_dev(f"C{i}") for i in range(2001)]),
    ]
    for b in bad:
        assert (await client.post(POST, headers=ctx["key"], json=b)).status_code == 422, b
    r = await client.post(POST, headers=ctx["key"], json=body)
    assert r.status_code == 200 and r.json() == {"inserted": 1, "updated": 0, "unchanged": 0}


async def test_upsert_is_idempotent_and_overwrites(client, ctx, db_session):
    first = _body(_dev("BCM-1", equipment_name="Pump", department="ICU"), _dev("BCM-2"))
    assert (await client.post(POST, headers=ctx["key"], json=first)).json() == {"inserted": 2, "updated": 0, "unchanged": 0}
    assert (await client.post(POST, headers=ctx["key"], json=first)).json() == {"inserted": 0, "updated": 0, "unchanged": 2}
    # Same key after trim/case; full record overwrites (department omitted -> cleared).
    r = await client.post(POST, headers=ctx["key"], json=_body(_dev("  bcm-1 ", equipment_name="Pump 2")))
    assert r.json() == {"inserted": 0, "updated": 1, "unchanged": 0}
    rows = (await db_session.execute(select(NsmartDevice).order_by(NsmartDevice.bcm_key))).scalars().all()
    assert [(d.bcm_key, d.bcm_code, d.equipment_name, d.department) for d in rows] == [
        ("bcm-1", "bcm-1", "Pump 2", None), ("bcm-2", "BCM-2", None, None)]
    # Duplicates inside one batch collapse to the last; a device missing from a batch is kept.
    r = await client.post(POST, headers=ctx["key"], json=_body(_dev("X9", brand="a"), _dev("x9", brand="b")))
    assert r.json() == {"inserted": 1, "updated": 0, "unchanged": 0}
    assert (await db_session.execute(select(NsmartDevice).where(NsmartDevice.bcm_key == "x9"))).scalar_one().brand == "b"
    assert len((await db_session.execute(select(NsmartDevice))).scalars().all()) == 3
    assert (await client.post(POST, headers=ctx["key"], json=_body())).json() == {"inserted": 0, "updated": 0, "unchanged": 0}


async def test_upsert_changes_no_equipment(client, ctx, db_session):
    eq = Equipment(equipment_name="Mine", bcm_code="BCM-EQ", asset_number="A-EQ", status=EquipmentStatus.ISSUED_TO_WARD)
    db_session.add(eq)
    await db_session.flush()
    await client.post(POST, headers=ctx["key"], json=_body(_dev("BCM-EQ", equipment_name="Other", nsmart_status="ซ่อม")))
    await db_session.refresh(eq)
    assert (eq.equipment_name, eq.status) == ("Mine", EquipmentStatus.ISSUED_TO_WARD)


async def test_read_roles_and_machine_key_rejected(client, ctx):
    assert (await client.get(GET)).status_code == 401
    assert (await client.get(GET, headers=ctx["key"])).status_code == 401
    for who in ("admin", "staff", "ro"):
        r = await client.get(GET, headers=ctx[who])
        assert r.status_code == 200 and r.json() == {"items": [], "total": 0, "last_synced_at": None}


async def test_links_pool_device_only_never_demo_loan_or_deleted(client, ctx, db_session):
    pool = Equipment(equipment_name="P", bcm_code=" Pool-1 ", asset_number="A1", status=EquipmentStatus.AVAILABLE_AT_POOL)
    demo = Equipment(equipment_name="D", bcm_code="SN-DEMO", asset_number="A2", status=EquipmentStatus.AVAILABLE_AT_POOL,
                     equipment_source="demo")
    loan = Equipment(equipment_name="L", bcm_code="BKN-1", asset_number="A3", status=EquipmentStatus.AVAILABLE_AT_POOL,
                     equipment_source="loan")
    gone = Equipment(equipment_name="G", bcm_code="GONE-1", asset_number="A4", status=EquipmentStatus.AVAILABLE_AT_POOL,
                     deleted_at=_now())
    db_session.add_all([pool, demo, loan, gone])
    await db_session.commit()
    await client.post(POST, headers=ctx["key"], json=_body(
        _dev("POOL-1"), _dev("SN-DEMO"), _dev("BKN-1"), _dev("GONE-1"), _dev("WARD-ONLY")))
    body = (await client.get(GET, headers=ctx["staff"])).json()
    links = {d["bcm_code"]: d["pool_equipment_id"] for d in body["items"]}
    assert links == {"POOL-1": str(pool.id), "SN-DEMO": None, "BKN-1": None, "GONE-1": None, "WARD-ONLY": None}
    assert body["total"] == 5 and body["last_synced_at"] is not None
    linked = (await client.get(GET, headers=ctx["staff"], params={"linked": "true"})).json()
    assert [d["bcm_code"] for d in linked["items"]] == ["POOL-1"]
    assert (await client.get(GET, headers=ctx["staff"], params={"linked": "false"})).json()["total"] == 4


async def test_search_and_paging(client, ctx):
    await client.post(POST, headers=ctx["key"], json=_body(
        *[_dev(f"B{i:03}", equipment_name="Monitor" if i % 2 else "Pump", department="ICU") for i in range(30)]))
    r = (await client.get(GET, headers=ctx["staff"], params={"q": "monitor", "limit": 10})).json()
    assert r["total"] == 15 and len(r["items"]) == 10
    r2 = (await client.get(GET, headers=ctx["staff"], params={"q": "monitor", "limit": 10, "offset": 10})).json()
    assert len(r2["items"]) == 5 and not {d["bcm_code"] for d in r["items"]} & {d["bcm_code"] for d in r2["items"]}
    assert (await client.get(GET, headers=ctx["staff"], params={"q": "b007"})).json()["total"] == 1
    assert (await client.get(GET, headers=ctx["staff"], params={"limit": 201})).status_code == 422


async def test_synced_at_normalised_to_utc(client, ctx, db_session):
    local = _now().astimezone(timezone(timedelta(hours=7)))
    await client.post(POST, headers=ctx["key"], json=_body(_dev("T1"), at=local))
    d = (await db_session.execute(select(NsmartDevice))).scalar_one()
    stored = d.synced_at if d.synced_at.tzinfo else d.synced_at.replace(tzinfo=timezone.utc)
    assert abs(stored - local) < timedelta(seconds=1)


DONE = "/api/v1/export/nsmart-devices/full-sync-complete"


async def test_full_sync_marks_missing_and_resend_clears(client, ctx, db_session):
    t0 = _now() - timedelta(hours=2)
    await client.post(POST, headers=ctx["key"], json=_body(_dev("K1"), _dev("K2"), _dev("K3"), at=t0))
    t1 = _now()
    # Full pass in two batches; K3 is no longer in N Smart.
    await client.post(POST, headers=ctx["key"], json=_body(_dev("K1"), at=t1))
    await client.post(POST, headers=ctx["key"], json=_body(_dev("K2"), at=t1))
    r = await client.post(DONE, headers=ctx["key"], json={"started_at": t1.isoformat()})
    assert r.status_code == 200 and r.json() == {"marked_missing": 1, "still_missing": 1}
    body = (await client.get(GET, headers=ctx["staff"], params={"missing": "true"})).json()
    assert [d["bcm_code"] for d in body["items"]] == ["K3"] and body["items"][0]["missing_since"]
    assert (await client.get(GET, headers=ctx["staff"], params={"missing": "false"})).json()["total"] == 2
    first_mark = body["items"][0]["missing_since"]
    # A second completed pass keeps the first missing_since.
    r = await client.post(DONE, headers=ctx["key"], json={"started_at": t1.isoformat()})
    assert r.json() == {"marked_missing": 0, "still_missing": 1}
    assert (await client.get(GET, headers=ctx["staff"], params={"missing": "true"})).json()["items"][0]["missing_since"] == first_mark
    # Device comes back: flag cleared and counted as an update.
    r = await client.post(POST, headers=ctx["key"], json=_body(_dev("K3")))
    assert r.json() == {"inserted": 0, "updated": 1, "unchanged": 0}
    assert (await client.get(GET, headers=ctx["staff"], params={"missing": "true"})).json()["total"] == 0
    assert len((await db_session.execute(select(NsmartDevice))).scalars().all()) == 3  # never deleted


async def test_full_sync_complete_auth(client, ctx):
    body = {"started_at": _now().isoformat()}
    assert (await client.post(DONE, json=body)).status_code == 401
    assert (await client.post(DONE, headers=ctx["admin"], json=body)).status_code == 401
    assert (await client.post(DONE, headers=ctx["keying"], json=body)).status_code == 403
    assert (await client.post(DONE, headers=ctx["key"], json={"started_at": "2026-12-14T10:00:00"})).status_code == 422
    assert (await client.post(DONE, headers=ctx["key"], json={**body, "x": 1})).status_code == 422
