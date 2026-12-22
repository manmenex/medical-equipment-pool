"""Governance D41: required defective reason (receipt + manual mark), pool staff
may mark a defective device usable again, and the เครื่องชำรุด report rows.
SQLite; the 0049 column is mirrored by the model."""
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.audit import AuditLog
from app.models.equipment import Equipment, EquipmentStatus, EquipmentStatusHistory
from app.models.master_data import Ward
from app.models.transaction import BorrowTransaction, TransactionStatus
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY
from tests.conftest import auth_headers as _auth_headers
from tests.conftest import create_ward as _create_ward
from tests.test_pr25e_b2_sync_ops import _user, dispatch_op, receipt_op

pytestmark = pytest.mark.asyncio
REPORT = "/api/v1/reports/defective"
LONG = "x" * 501


async def _equipment(client, admin, n):
    resp = await client.post(
        "/api/v1/equipment", headers=admin, json={"asset_number": f"AST-D41-{n}", "equipment_name": f"Pump {n}"}
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


@pytest.fixture
async def ctx(client, seeded_users):
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    return {
        "admin": admin,
        "staff": staff,
        "ro": await _auth_headers(client, ROLE_READ_ONLY),
        "staff_id": await _user(client, staff),
        "ward": await _create_ward(client, admin, "W-D41", "Ward D41"),
        "eq1": await _equipment(client, admin, 1),
        "eq2": await _equipment(client, admin, 2),
    }


async def _dispatch(client, headers, eq, ward):
    resp = await client.post(
        "/api/v1/borrow", headers=headers, json={"equipment_id": eq, "ward_id": ward, "dispatch_type": "on_demand"}
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _status(client, headers, eq, status, reason=None):
    body = {"status": status} if reason is None else {"status": status, "reason": reason}
    return await client.post(f"/api/v1/equipment/{eq}/status", headers=headers, json=body)


async def _tx(db, tx_id):
    db.expire_all()
    return (await db.execute(select(BorrowTransaction).where(BorrowTransaction.id == uuid.UUID(tx_id)))).scalar_one()


# ---------------------------------------------------------------- receipt


async def test_defective_receipt_requires_reason_and_stores_it(client, ctx, db_session):
    tx = await _dispatch(client, ctx["staff"], ctx["eq1"], ctx["ward"])
    url = f"/api/v1/return/{tx['id']}"
    for body in (
        {"receipt_outcome": "defective"},
        {"receipt_outcome": "defective", "defect_reason": "   "},
        {"receipt_outcome": "defective", "defect_reason": LONG},
    ):
        resp = await client.post(url, headers=ctx["staff"], json=body)
        assert resp.status_code == 422, (body, resp.text)
    assert (await _tx(db_session, tx["id"])).status == TransactionStatus.OPEN  # nothing written

    resp = await client.post(
        url, headers=ctx["staff"], json={"receipt_outcome": "defective", "defect_reason": "  จอแตก/หน้าจอเสีย; Alarm/Error  "}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["defect_reason"] == "จอแตก/หน้าจอเสีย; Alarm/Error"
    row = await _tx(db_session, tx["id"])
    assert row.defect_reason == "จอแตก/หน้าจอเสีย; Alarm/Error" and row.condition_on_return == "defective"
    hist = (await db_session.execute(select(EquipmentStatusHistory).where(
        EquipmentStatusHistory.to_status == "unavailable_defective"))).scalar_one()
    assert hist.reason == "Returned as defective: จอแตก/หน้าจอเสีย; Alarm/Error"
    audit = (await db_session.execute(select(AuditLog).where(AuditLog.action == "return"))).scalars().all()
    assert any((a.after_data or {}).get("defect_reason") == "จอแตก/หน้าจอเสีย; Alarm/Error" for a in audit)


async def test_usable_receipt_never_stores_a_reason(client, ctx, db_session):
    tx = await _dispatch(client, ctx["staff"], ctx["eq1"], ctx["ward"])
    resp = await client.post(
        f"/api/v1/return/{tx['id']}", headers=ctx["staff"], json={"receipt_outcome": "usable", "defect_reason": "ignored"}
    )
    assert resp.status_code == 200, resp.text
    assert (await _tx(db_session, tx["id"])).defect_reason is None


async def test_receipt_batch_requires_a_reason_per_defective_item(client, ctx, db_session):
    ta = await _dispatch(client, ctx["staff"], ctx["eq1"], ctx["ward"])
    tb = await _dispatch(client, ctx["staff"], ctx["eq2"], ctx["ward"])
    bad = await client.post(
        "/api/v1/transactions/receipt-batch",
        headers=ctx["staff"],
        json={"items": [{"transaction_id": ta["id"], "receipt_outcome": "defective"}]},
    )
    assert bad.status_code == 422
    ok = await client.post(
        "/api/v1/transactions/receipt-batch",
        headers=ctx["staff"],
        json={
            "items": [
                {"transaction_id": ta["id"], "receipt_outcome": "defective", "defect_reason": "สายชาร์จขาด/เสีย"},
                {"transaction_id": tb["id"], "receipt_outcome": "usable"},
            ]
        },
    )
    assert ok.status_code == 200 and ok.json()["succeeded"] == 2, ok.text
    assert (await _tx(db_session, ta["id"])).defect_reason == "สายชาร์จขาด/เสีย"
    assert (await _tx(db_session, tb["id"])).defect_reason is None


async def test_switch_action_to_defective_receipt_requires_reason(client, ctx, db_session):
    first = await _dispatch(client, ctx["staff"], ctx["eq1"], ctx["ward"])
    await client.post(f"/api/v1/return/{first['id']}", headers=ctx["staff"], json={"receipt_outcome": "usable"})
    wrong = await _dispatch(client, ctx["staff"], ctx["eq1"], ctx["ward"])
    # (dispatch to a free device then switch to receipt)
    url = f"/api/v1/transactions/{wrong['id']}/switch-action"
    resp = await client.post(url, headers=ctx["staff"], json={"reason": "it was a return", "outcome": "defective"})
    assert resp.status_code == 422, resp.text


async def test_void_of_a_defective_receipt_clears_its_reason(client, ctx, db_session):
    tx = await _dispatch(client, ctx["staff"], ctx["eq1"], ctx["ward"])
    await client.post(
        f"/api/v1/return/{tx['id']}", headers=ctx["staff"], json={"receipt_outcome": "defective", "defect_reason": "Pole Clamp หัก"}
    )
    resp = await client.post(f"/api/v1/transactions/{tx['id']}/void", headers=ctx["staff"], json={"reason": "keyed wrong"})
    assert resp.status_code == 200, resp.text
    row = await _tx(db_session, tx["id"])
    assert row.defect_reason is None and row.status == TransactionStatus.OPEN


# ---------------------------------------------------------------- offline


async def test_offline_replay_stores_reason_and_accepts_older_items_without_one(client, ctx, db_session):
    d1 = dispatch_op(ctx["staff_id"], ctx["eq1"], ctx["ward"], seq=1)
    d2 = dispatch_op(ctx["staff_id"], ctx["eq2"], ctx["ward"], seq=2)
    with_reason = receipt_op(ctx["staff_id"], d1["op_id"], seq=3, outcome="defective")
    with_reason["receipt"]["defect_reason"] = "เปิดไม่ติด/แบตเสีย"
    older = receipt_op(ctx["staff_id"], d2["op_id"], seq=4, outcome="defective")  # queued before D41: no reason
    r = await client.post("/api/v1/sync/operations", headers=ctx["staff"], json={"operations": [d1, d2, with_reason, older]})
    assert r.status_code == 200, r.text
    assert [x["result"] for x in r.json()["results"]] == ["applied"] * 4
    assert (await _tx(db_session, d1["op_id"])).defect_reason == "เปิดไม่ติด/แบตเสีย"
    legacy = await _tx(db_session, d2["op_id"])
    assert legacy.defect_reason is None and legacy.condition_on_return == "defective"


# ---------------------------------------------------------------- manual mark / usable again


async def test_manual_mark_defective_requires_reason(client, ctx, db_session):
    for reason in (None, "", "   ", LONG):
        resp = await _status(client, ctx["staff"], ctx["eq1"], "unavailable_defective", reason)
        assert resp.status_code == 422, (reason, resp.text)
    eq = await db_session.get(Equipment, uuid.UUID(ctx["eq1"]))
    assert eq.status == EquipmentStatus.AVAILABLE_AT_POOL

    resp = await _status(client, ctx["staff"], ctx["eq1"], "unavailable_defective", "  จอแตก/หน้าจอเสีย ")
    assert resp.status_code == 200, resp.text
    hist = (await db_session.execute(select(EquipmentStatusHistory))).scalars().all()
    assert [(h.from_status, h.to_status, h.reason) for h in hist][-1] == (
        "available_at_pool", "unavailable_defective", "จอแตก/หน้าจอเสีย"
    )
    audit = (await db_session.execute(select(AuditLog).where(AuditLog.action == "status_change"))).scalar_one()
    assert audit.after_data == {"status": "unavailable_defective", "reason": "จอแตก/หน้าจอเสีย"}


async def test_pool_staff_and_admin_may_mark_usable_again_read_only_may_not(client, ctx, db_session):
    for who, eq in (("staff", ctx["eq1"]), ("admin", ctx["eq2"])):
        assert (await _status(client, ctx[who], eq, "unavailable_defective", "Alarm/Error")).status_code == 200
    assert (await _status(client, ctx["ro"], ctx["eq1"], "available_at_pool", "x")).status_code == 403
    # staff, optional note; admin, no note
    ok = await _status(client, ctx["staff"], ctx["eq1"], "available_at_pool", "เปลี่ยนแบตแล้ว")
    assert ok.status_code == 200 and ok.json()["status"] == "available_at_pool"
    ok2 = await _status(client, ctx["admin"], ctx["eq2"], "available_at_pool")
    assert ok2.status_code == 200
    assert (await _status(client, ctx["staff"], ctx["eq1"], "unavailable_defective", "again")).status_code == 200
    too_long = await _status(client, ctx["staff"], ctx["eq1"], "available_at_pool", LONG)
    assert too_long.status_code == 422
    hist = (await db_session.execute(
        select(EquipmentStatusHistory).where(EquipmentStatusHistory.from_status == "unavailable_defective",
                                             EquipmentStatusHistory.to_status == "available_at_pool"))).scalars().all()
    assert sorted(h.reason or "" for h in hist) == ["", "เปลี่ยนแบตแล้ว"]
    gone = (await client.get(REPORT, headers=ctx["staff"])).json()
    assert [i["equipment_id"] for i in gone["items"]] == [ctx["eq1"]]


async def test_decommission_stays_administrator_only(client, ctx):
    assert (await _status(client, ctx["staff"], ctx["eq1"], "unavailable_defective", "broken")).status_code == 200
    assert (await _status(client, ctx["staff"], ctx["eq1"], "decommissioned", "retire")).status_code == 403
    assert (await _status(client, ctx["admin"], ctx["eq1"], "decommissioned", "retire")).status_code == 200


# ---------------------------------------------------------------- report rows


async def test_report_shows_receipt_reason_and_manual_mark_time_who_reason(client, ctx, db_session):
    tx = await _dispatch(client, ctx["staff"], ctx["eq1"], ctx["ward"])
    await client.post(
        f"/api/v1/return/{tx['id']}", headers=ctx["staff"], json={"receipt_outcome": "defective", "defect_reason": "จอแตก"}
    )
    assert (await _status(client, ctx["staff"], ctx["eq2"], "unavailable_defective", "Alarm/Error")).status_code == 200
    items = {i["equipment_id"]: i for i in (await client.get(REPORT, headers=ctx["staff"])).json()["items"]}
    receipt, manual = items[ctx["eq1"]], items[ctx["eq2"]]
    assert receipt["source"] == "receipt" and receipt["defect_reason"] == "จอแตก" and receipt["transaction_no"]
    assert manual["source"] == "manual" and manual["defect_reason"] == "Alarm/Error"
    assert manual["marked_at"] is not None and manual["marked_by"] and manual["days_since"] == 0
    assert manual["transaction_no"] is None and manual["received_at"] is None


async def _seed_defective(db, n):
    eq = Equipment(equipment_name=f"Dev{n}", bcm_code=f"BCM-D41-{n}", status=EquipmentStatus.UNAVAILABLE_DEFECTIVE,
                   created_at=datetime(2026, 1, 1, tzinfo=timezone.utc))
    db.add(eq)
    await db.flush()
    return eq


def _receipt(eq, no, *, days_ago, reason, status=TransactionStatus.CLOSED):
    return BorrowTransaction(
        transaction_no=no, equipment_id=eq.id, status=status, condition_on_return="defective", defect_reason=reason,
        borrowed_at=datetime.now(timezone.utc) - timedelta(days=days_ago + 1),
        returned_at=datetime.now(timezone.utc) - timedelta(days=days_ago),
    )


def _mark(eq, *, days_ago, reason):
    return EquipmentStatusHistory(
        equipment_id=eq.id, from_status="available_at_pool", to_status="unavailable_defective", reason=reason,
        changed_at=datetime.now(timezone.utc) - timedelta(days=days_ago),
    )


async def test_report_uses_the_later_of_receipt_and_manual_mark(client, ctx, db_session):
    a = await _seed_defective(db_session, 1)  # receipt 10 days ago, manual mark 2 days ago -> manual
    db_session.add_all([_receipt(a, "TD41-A", days_ago=10, reason="old receipt"), _mark(a, days_ago=2, reason="new mark")])
    b = await _seed_defective(db_session, 2)  # manual mark 9 days ago, receipt 3 days ago -> receipt
    db_session.add_all([_mark(b, days_ago=9, reason="old mark"), _receipt(b, "TD41-B", days_ago=3, reason="new receipt")])
    await db_session.commit()
    items = {i["bcm_code"]: i for i in (await client.get(REPORT, headers=ctx["staff"])).json()["items"]}
    assert items["BCM-D41-1"]["source"] == "manual" and items["BCM-D41-1"]["defect_reason"] == "new mark"
    assert items["BCM-D41-1"]["transaction_no"] is None
    assert items["BCM-D41-2"]["source"] == "receipt" and items["BCM-D41-2"]["defect_reason"] == "new receipt"


async def test_report_ignores_a_voided_newest_receipt_and_soft_deleted_equipment(client, ctx, db_session):
    a = await _seed_defective(db_session, 1)
    db_session.add_all([
        _receipt(a, "TD41-OLD", days_ago=8, reason="kept"),
        _receipt(a, "TD41-VOID", days_ago=1, reason="voided newest", status=TransactionStatus.VOIDED),
    ])
    gone = await _seed_defective(db_session, 2)
    gone.deleted_at = datetime.now(timezone.utc)
    db_session.add(_receipt(gone, "TD41-GONE", days_ago=1, reason="deleted device"))
    await db_session.commit()
    body = (await client.get(REPORT, headers=ctx["staff"])).json()
    assert [i["bcm_code"] for i in body["items"]] == ["BCM-D41-1"]
    row = body["items"][0]
    assert row["transaction_no"] == "TD41-OLD" and row["defect_reason"] == "kept"
    assert "deleted device" not in str(body) and "voided newest" not in str(body)
