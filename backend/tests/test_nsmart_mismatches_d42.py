"""D42: N Smart vs MEP mismatches reported by the external tool; display-only list. SQLite."""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.equipment import Equipment, EquipmentStatus
from app.models.export import NsmartMismatch, NsmartMismatchSnapshot
from app.models.master_data import Ward
from app.models.transaction import BorrowTransaction, TransactionStatus
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio

POST = "/api/v1/export/nsmart-mismatches"
GET = "/api/v1/reports/nsmart-mismatches"


def _now():
    return datetime.now(timezone.utc)


def _item(code, kind="nsmart_lent_mep_returned", **kw):
    return {"bcm_code": code, "kind": kind, **kw}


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
        "key": await key(scope_keying_report=True),
        "plain": await key(),
    }


async def test_auth_scope_and_validation(client, ctx):
    body = {"snapshot_at": _now().isoformat(), "items": [_item("A1")]}
    assert (await client.post(POST, json=body)).status_code == 401
    assert (await client.post(POST, headers=ctx["admin"], json=body)).status_code == 401  # human token
    assert (await client.post(POST, headers=ctx["plain"], json=body)).status_code == 403
    bad = [
        {**body, "extra": 1},
        {**body, "items": [_item("A1", hn="1234567")]},
        {**body, "items": [_item("A1", kind="nope")]},
        {**body, "items": [_item("")]},
        {**body, "snapshot_at": "2026-12-06T10:00:00"},  # naive rejected
        {**body, "snapshot_at": "nope"},
        {**body, "items": [_item(f"C{i}") for i in range(2001)]},
    ]
    for b in bad:
        assert (await client.post(POST, headers=ctx["key"], json=b)).status_code == 422, b
    r = await client.post(POST, headers=ctx["key"], json=body)
    assert r.status_code == 200 and r.json() == {"accepted": 1}


async def test_replace_semantics_and_empty_snapshot(client, ctx, db_session):
    at = _now().isoformat()
    r = await client.post(POST, headers=ctx["key"], json={"snapshot_at": at, "items": [_item("A1"), _item("A2"), _item("a1")]})
    assert r.json() == {"accepted": 2}  # a1 collapses with A1 (same kind)
    await client.post(POST, headers=ctx["key"], json={"snapshot_at": at, "items": [_item("B1", "ward_differs")]})
    rows = (await db_session.execute(select(NsmartMismatch))).scalars().all()
    assert [(x.bcm_code, x.kind) for x in rows] == [("B1", "ward_differs")]  # replaced, not merged
    await client.post(POST, headers=ctx["key"], json={"snapshot_at": at, "items": []})
    assert (await db_session.execute(select(NsmartMismatch))).scalars().all() == []
    snaps = (await db_session.execute(select(NsmartMismatchSnapshot))).scalars().all()
    assert len(snaps) == 1 and snaps[0].item_count == 0
    body = (await client.get(GET, headers=ctx["staff"])).json()
    assert body["has_snapshot"] is True and body["total"] == 0 and body["stale"] is False


async def test_snapshot_at_offset_normalised_to_utc(client, ctx, db_session):
    local = _now().astimezone(timezone(timedelta(hours=7)))
    r = await client.post(POST, headers=ctx["key"], json={"snapshot_at": local.isoformat(), "items": []})
    assert r.status_code == 200
    snap = (await db_session.execute(select(NsmartMismatchSnapshot))).scalar_one()
    stored = snap.snapshot_at if snap.snapshot_at.tzinfo else snap.snapshot_at.replace(tzinfo=timezone.utc)
    assert stored.utcoffset() == timedelta(0) and abs(stored - local) < timedelta(seconds=1)
    body = (await client.get(GET, headers=ctx["admin"])).json()
    assert body["age_minutes"] in (0, 1)


async def test_get_requires_login_and_roles_and_no_snapshot(client, ctx):
    assert (await client.get(GET)).status_code == 401
    assert (await client.get(GET, headers=ctx["ro"])).status_code == 403
    assert (await client.get(GET, headers=ctx["key"])).status_code == 401  # machine key not accepted
    for who in ("admin", "staff"):
        r = await client.get(GET, headers=ctx[who])
        assert r.status_code == 200 and r.json()["has_snapshot"] is False and r.json()["items"] == []


async def test_stale_after_one_hour(client, ctx):
    old = (_now() - timedelta(minutes=61)).isoformat()
    await client.post(POST, headers=ctx["key"], json={"snapshot_at": old, "items": []})
    body = (await client.get(GET, headers=ctx["staff"])).json()
    assert body["stale"] is True and body["age_minutes"] >= 61
    fresh = (_now() - timedelta(minutes=30)).isoformat()
    await client.post(POST, headers=ctx["key"], json={"snapshot_at": fresh, "items": []})
    assert (await client.get(GET, headers=ctx["staff"])).json()["stale"] is False


async def _eq(db, n, status, ward=None, open_dispatch=False):
    eq = Equipment(equipment_name=f"Dev{n}", bcm_code=f"BCM-NS-{n}", asset_number=f"ANS-{n}", status=status)
    db.add(eq)
    await db.flush()
    if open_dispatch:
        db.add(BorrowTransaction(
            transaction_no=f"TNS-{n}", equipment_id=eq.id, status=TransactionStatus.OPEN,
            ward_id=ward.id, borrowed_at=_now(), hn_ciphertext="gAAAAA-SECRET-HN", hn_recorded=True,
        ))
    await db.flush()
    return eq


async def test_join_current_state_and_maybe_resolved(client, ctx, db_session):
    w5, w6 = Ward(code="W5A", name="Ward 5A"), Ward(code="W6A", name="Ward 6A")
    db_session.add_all([w5, w6])
    await db_session.flush()
    e1 = await _eq(db_session, 1, EquipmentStatus.AVAILABLE_AT_POOL)       # lent in N Smart, MEP returned: still mismatch
    e2 = await _eq(db_session, 2, EquipmentStatus.ISSUED_TO_WARD, w5, True)    # lent in N Smart, MEP now out: resolved
    await _eq(db_session, 3, EquipmentStatus.ISSUED_TO_WARD, w5, True)         # MEP out, N Smart not lent: still mismatch
    await _eq(db_session, 4, EquipmentStatus.AVAILABLE_AT_POOL)            # MEP-out claim, now returned: resolved
    await _eq(db_session, 5, EquipmentStatus.ISSUED_TO_WARD, w5, True)         # ward differs, still differs
    await _eq(db_session, 6, EquipmentStatus.ISSUED_TO_WARD, w6, True)         # ward differs, now equals N Smart dept
    await db_session.commit()
    items = [
        _item("BCM-NS-1", nsmart_dept="W5A", nsmart_order="BR-1", nsmart_borrowed_at="2026-12-05 14:30"),
        _item("bcm-ns-2"),
        _item("BCM-NS-3", "mep_out_nsmart_not_lent"),
        _item("BCM-NS-4", "mep_out_nsmart_not_lent"),
        _item("BCM-NS-5", "ward_differs", nsmart_dept="W9A"),
        _item("BCM-NS-6", "ward_differs", nsmart_dept="ward 6a"),
        _item("UNKNOWN-9"),
    ]
    r = await client.post(POST, headers=ctx["key"], json={"snapshot_at": _now().isoformat(), "items": items})
    assert r.json() == {"accepted": 7}
    body = (await client.get(GET, headers=ctx["staff"])).json()
    assert body["total"] == 7 and body["stale"] is False
    by = {i["bcm_code"].upper(): i for i in body["items"]}
    kinds = ["nsmart_lent_mep_returned", "mep_out_nsmart_not_lent", "ward_differs"]
    assert [i["kind"] for i in body["items"]] == sorted((i["kind"] for i in body["items"]), key=kinds.index)
    one = by["BCM-NS-1"]
    assert one["equipment_id"] == str(e1.id) and one["equipment_name"] == "Dev1"
    assert one["mep_status"] == "available_at_pool" and one["mep_open_dispatch"] is False and one["mep_ward"] is None
    assert one["nsmart_dept"] == "W5A" and one["nsmart_order"] == "BR-1" and one["nsmart_borrowed_at"] == "2026-12-05 14:30"
    assert one["maybe_resolved"] is False
    assert by["BCM-NS-2"]["maybe_resolved"] is True and by["BCM-NS-2"]["mep_ward"] == "Ward 5A"
    assert by["BCM-NS-3"]["maybe_resolved"] is False and by["BCM-NS-3"]["mep_open_dispatch"] is True
    assert by["BCM-NS-4"]["maybe_resolved"] is True
    assert by["BCM-NS-5"]["maybe_resolved"] is False and by["BCM-NS-5"]["mep_ward"] == "Ward 5A"
    assert by["BCM-NS-6"]["maybe_resolved"] is True
    unk = by["UNKNOWN-9"]
    assert unk["equipment_id"] is None and unk["mep_status"] is None and unk["maybe_resolved"] is False
    assert "gAAAAA" not in str(body) and "hn" not in {k.lower() for i in body["items"] for k in i}
    # display only: states and transactions untouched
    await db_session.refresh(e2)
    assert e2.status == EquipmentStatus.ISSUED_TO_WARD


async def test_soft_deleted_device_is_not_matched(client, ctx, db_session):
    gone = Equipment(equipment_name="Gone", bcm_code="SD-1", asset_number="ASD-1",
                     status=EquipmentStatus.AVAILABLE_AT_POOL, deleted_at=_now())
    live = Equipment(equipment_name="Live", bcm_code="SD-2", asset_number="ASD-2",
                     status=EquipmentStatus.AVAILABLE_AT_POOL)
    db_session.add_all([gone, live])
    await db_session.commit()
    await client.post(POST, headers=ctx["key"], json={
        "snapshot_at": _now().isoformat(), "items": [_item("SD-1"), _item("SD-2")]})
    by = {i["bcm_code"]: i for i in (await client.get(GET, headers=ctx["staff"])).json()["items"]}
    assert by["SD-1"]["equipment_id"] is None and by["SD-1"]["mep_status"] is None
    assert by["SD-2"]["equipment_id"] == str(live.id)


async def test_code_collision_prefers_pool_over_demo_and_trims(client, ctx, db_session):
    demo = Equipment(equipment_name="Demo", bcm_code="SN-1", asset_number="AD-1",
                     status=EquipmentStatus.AVAILABLE_AT_POOL, equipment_source="demo")
    pool = Equipment(equipment_name="Pool", bcm_code="SN-1 ", asset_number="AP-1",
                     status=EquipmentStatus.AVAILABLE_AT_POOL, equipment_source="pool")
    db_session.add_all([demo, pool])
    await db_session.commit()
    await client.post(POST, headers=ctx["key"], json={"snapshot_at": _now().isoformat(), "items": [_item("  sn-1")]})
    item = (await client.get(GET, headers=ctx["staff"])).json()["items"][0]
    assert item["bcm_code"] == "sn-1" and item["equipment_id"] == str(pool.id)
