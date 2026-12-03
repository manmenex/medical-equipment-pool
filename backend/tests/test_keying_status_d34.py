"""D34: keying status report-back from the export consumer. SQLite."""
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select, update

from app.models.audit import AuditLog
from app.models.export import ExportEvent, KeyedStatus
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF
from tests.conftest import auth_headers as _auth_headers
from tests.conftest import create_ward as _create_ward

pytestmark = pytest.mark.asyncio
NOW = "2026-12-02T07:15:00Z"
PENDING = {"status": "pending", "nsmart_ref": None, "message": None, "keyed_at": None, "superseded_keyed": False}


@pytest.fixture
async def ctx(client, seeded_users):
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    ward = await _create_ward(client, admin, "W-D34", "Ward D34")
    return {"admin": admin, "staff": staff, "ward": ward, "n": 0}


async def _key(client, admin, **scopes):
    r = await client.post("/api/v1/export-keys", headers=admin, json={"name": "k", **scopes})
    assert r.status_code == 201, r.text
    return r.json(), {"X-API-Key": r.json()["key"]}


async def _tx(client, ctx, receive=False):
    ctx["n"] += 1
    r = await client.post(
        "/api/v1/equipment",
        headers=ctx["admin"],
        json={"asset_number": f"AST-D34-{ctx['n']}", "equipment_name": "Pump", "bcm_code": f"BCM-D34-{ctx['n']}"},
    )
    eq = r.json()["id"]
    r = await client.post("/api/v1/borrow", headers=ctx["staff"], json={"equipment_id": eq, "ward_id": ctx["ward"]})
    assert r.status_code == 201, r.text
    tx = r.json()
    if receive:
        r = await client.post(f"/api/v1/return/{tx['id']}", headers=ctx["staff"], json={"receipt_outcome": "usable"})
        assert r.status_code == 200, r.text
    return tx


async def _event_ids(db_session, tx_id):
    rows = (
        await db_session.execute(
            select(ExportEvent).where(ExportEvent.transaction_id == uuid.UUID(tx_id)).order_by(ExportEvent.seq)
        )
    ).scalars().all()
    return {e.event_type: str(e.event_id) for e in rows if not e.correction}


def _rep(event_id, status="keyed", **kw):
    return {"event_id": event_id, "status": status, "keyed_at": NOW, **kw}


async def _lookup(client, ctx, *tx_ids):
    r = await client.get("/api/v1/keying-status", headers=ctx["staff"], params={"transaction_ids": ",".join(tx_ids)})
    assert r.status_code == 200, r.text
    return r.json()["items"]


async def test_scope_required_and_audited(client, ctx, db_session):
    plain, pk = await _key(client, ctx["admin"])
    assert plain["scope_keying_report"] is False
    body = {"reports": [_rep(str(uuid.uuid4()))]}
    assert (await client.post("/api/v1/export/keying-status", headers=pk, json=body)).status_code == 403
    assert (await client.post("/api/v1/export/keying-status", json=body)).status_code == 401
    assert (await client.post("/api/v1/export/keying-status", headers=ctx["admin"], json=body)).status_code == 401
    denied = await client.post(
        "/api/v1/export-keys", headers=ctx["staff"], json={"name": "x", "scope_keying_report": True}
    )
    assert denied.status_code == 403
    k, kk = await _key(client, ctx["admin"], scope_keying_report=True)
    assert k["scope_keying_report"] is True
    assert (await client.post("/api/v1/export/keying-status", headers=kk, json=body)).status_code == 200
    audits = (await db_session.execute(select(AuditLog).where(AuditLog.entity_type == "export_api_key"))).scalars().all()
    assert any((a.after_data or {}).get("scope_keying_report") is True for a in audits)


async def test_batch_validation_and_no_hn(client, ctx):
    _, kk = await _key(client, ctx["admin"], scope_keying_report=True)
    eid = str(uuid.uuid4())

    async def post(body):
        return await client.post("/api/v1/export/keying-status", headers=kk, json=body)

    assert (await post({"reports": []})).status_code == 422
    assert (await post({"reports": [_rep(eid)] * 501})).status_code == 422
    assert (await post({"reports": [_rep(eid, status="done")]})).status_code == 422
    assert (await post({"reports": [_rep(eid, nsmart_ref="x" * 65)]})).status_code == 422
    assert (await post({"reports": [_rep(eid, message="x" * 201)]})).status_code == 422
    assert (await post({"reports": [{"event_id": "nope", "status": "keyed", "keyed_at": NOW}]})).status_code == 422
    assert (await post({"reports": [{"event_id": eid, "status": "keyed"}]})).status_code == 422
    # HN or any extra key is rejected, never stored
    assert (await post({"reports": [_rep(eid, hn="123456")]})).status_code == 422
    assert (await post({"reports": [_rep(eid)], "hn": "1"})).status_code == 422
    boundary = [_rep(eid, nsmart_ref="x" * 64, message="y" * 200)] * 500
    assert (await post({"reports": boundary})).status_code == 200


async def test_idempotent_upsert_unknown_and_lookup(client, ctx, db_session):
    _, kk = await _key(client, ctx["admin"], scope_keying_report=True)
    tx = await _tx(client, ctx, receive=True)
    ev = await _event_ids(db_session, tx["id"])
    assert (await _lookup(client, ctx, tx["id"]))[tx["id"]] == {"dispatch": PENDING, "receipt": PENDING}

    ghost = str(uuid.uuid4())
    body = {"reports": [_rep(ev["dispatch"], "failed", message="timeout"), _rep(ghost)]}
    r = await client.post("/api/v1/export/keying-status", headers=kk, json=body)
    assert r.status_code == 200
    assert r.json() == {"accepted": 1, "rejected": [{"event_id": ghost, "reason": "unknown_event"}]}

    body = {
        "reports": [
            _rep(ev["dispatch"], "failed"),
            _rep(ev["dispatch"], "keyed", nsmart_ref="RSV-1"),
            _rep(ev["receipt"], "manual", message="key by hand"),
        ]
    }
    for _ in range(2):
        r = await client.post("/api/v1/export/keying-status", headers=kk, json=body)
        assert r.json() == {"accepted": 2, "rejected": []}
    assert len((await db_session.execute(select(KeyedStatus))).scalars().all()) == 2
    items = (await _lookup(client, ctx, tx["id"]))[tx["id"]]
    assert items["dispatch"]["status"] == "keyed" and items["dispatch"]["nsmart_ref"] == "RSV-1"
    assert items["receipt"]["status"] == "manual" and items["receipt"]["message"] == "key by hand"


async def test_lookup_validation_and_roles(client, ctx):
    r = await client.get("/api/v1/keying-status", headers=ctx["staff"], params={"transaction_ids": "bad"})
    assert r.status_code in (400, 422)
    r = await client.get("/api/v1/keying-status", params={"transaction_ids": str(uuid.uuid4())})
    assert r.status_code in (401, 403)
    items = await _lookup(client, ctx, str(uuid.uuid4()))
    assert list(items.values()) == [{"dispatch": None, "receipt": None}]


async def test_cancelled_when_keyed_event_is_compensated(client, ctx, db_session):
    _, kk = await _key(client, ctx["admin"], scope_keying_report=True)
    tx = await _tx(client, ctx)
    ev = await _event_ids(db_session, tx["id"])
    await client.post("/api/v1/export/keying-status", headers=kk, json={"reports": [_rep(ev["dispatch"])]})
    await db_session.execute(update(ExportEvent).values(created_at=datetime.now(timezone.utc) - timedelta(hours=1)))
    await db_session.commit()
    r = await client.post(f"/api/v1/transactions/{tx['id']}/void", headers=ctx["staff"], json={"reason": "wrong entry"})
    assert r.status_code == 200, r.text
    item = (await _lookup(client, ctx, tx["id"]))[tx["id"]]
    assert item["dispatch"]["status"] == "cancelled"


async def test_offset_keyed_at_is_stored_as_the_same_utc_instant(client, ctx, db_session):
    _, kk = await _key(client, ctx["admin"], scope_keying_report=True)
    tx = await _tx(client, ctx)
    ev = await _event_ids(db_session, tx["id"])
    r = await client.post(
        "/api/v1/export/keying-status",
        headers=kk,
        json={"reports": [_rep(ev["dispatch"], keyed_at="2026-12-02T14:15:00+07:00")]},
    )
    assert r.status_code == 200, r.text
    row = (await db_session.execute(select(KeyedStatus))).scalars().one()
    assert row.keyed_at == datetime(2026, 12, 2, 7, 15, tzinfo=timezone.utc)
    item = (await _lookup(client, ctx, tx["id"]))[tx["id"]]
    assert item["dispatch"]["keyed_at"].startswith("2026-12-02T07:15:00")


async def test_keyed_event_superseded_by_ward_change_warns_beside_live_badge(client, ctx, db_session):
    _, kk = await _key(client, ctx["admin"], scope_keying_report=True)
    ward_b = await _create_ward(client, ctx["admin"], "W-D34B", "Ward D34B")
    tx = await _tx(client, ctx)
    ev = await _event_ids(db_session, tx["id"])
    await client.post("/api/v1/export/keying-status", headers=kk, json={"reports": [_rep(ev["dispatch"])]})
    await db_session.execute(update(ExportEvent).values(created_at=datetime.now(timezone.utc) - timedelta(hours=1)))
    await db_session.commit()
    r = await client.post(
        f"/api/v1/transactions/{tx['id']}/correct-ward",
        headers=ctx["admin"],
        json={"ward_id": ward_b, "reason": "wrong ward"},
    )
    assert r.status_code == 200, r.text
    d = (await _lookup(client, ctx, tx["id"]))[tx["id"]]["dispatch"]
    assert d["status"] == "pending" and d["superseded_keyed"] is True
