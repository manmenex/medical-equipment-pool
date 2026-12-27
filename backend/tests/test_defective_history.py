"""Read-only defective history (/reports/defective/history): episodes built from
status history + receipts. No HN, soft-deleted excluded."""
from datetime import datetime, timedelta, timezone

import pytest

from app.models.equipment import Equipment, EquipmentStatus, EquipmentStatusHistory
from app.models.master_data import EquipmentCategory, Ward
from app.models.transaction import BorrowTransaction, TransactionStatus
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio
URL = "/api/v1/reports/defective/history"
HN_TOKEN = "gAAAAA-SECRET-HN-TOKEN"
NOW = datetime.now(timezone.utc)


def _ago(days, minutes=0):
    return NOW - timedelta(days=days, minutes=minutes)


async def _eq(db, n, status=EquipmentStatus.AVAILABLE_AT_POOL, category=None, deleted=False):
    eq = Equipment(
        equipment_name=f"Dev{n}", bcm_code=f"BCM-DH-{n}", asset_number=f"ADH-{n}", status=status,
        category_id=category.id if category else None, created_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
        deleted_at=NOW if deleted else None,
    )
    db.add(eq)
    await db.flush()
    return eq


def _hist(eq, frm, to, at, reason=None):
    return EquipmentStatusHistory(equipment_id=eq.id, from_status=frm, to_status=to, changed_at=at, reason=reason)


def _receipt(eq, no, returned_at, reason=None, ward=None, receipt_ward=None, status=TransactionStatus.CLOSED):
    return BorrowTransaction(
        transaction_no=no, equipment_id=eq.id, status=status, condition_on_return="defective",
        defect_reason=reason, ward_id=ward.id if ward else None,
        receipt_ward_id=receipt_ward.id if receipt_ward else None, receipt_keyer_label="สมชาย",
        hn_ciphertext=HN_TOKEN, hn_recorded=True, borrowed_at=returned_at - timedelta(days=1),
        returned_at=returned_at,
    )


async def test_episodes_receipt_fixed_manual_ongoing_and_decommissioned(client, seeded_users, db_session):
    cat = EquipmentCategory(name="Pump")
    wa, wb = Ward(code="HA", name="Ward A"), Ward(code="HB", name="Ward B")
    db_session.add_all([cat, wa, wb])
    await db_session.flush()
    # eq1: receipt-defective 10d ago, fixed 4d ago; then manual mark 2d ago, still defective.
    e1 = await _eq(db_session, 1, EquipmentStatus.UNAVAILABLE_DEFECTIVE, cat)
    db_session.add_all([
        _receipt(e1, "TH-1", _ago(10), "จอแตก", wa, wb),
        _hist(e1, "borrowed_out", "unavailable_defective", _ago(10), "Returned as defective: จอแตก"),
        _hist(e1, "unavailable_defective", "available_at_pool", _ago(4), "เปลี่ยนจอแล้ว"),
        _hist(e1, "available_at_pool", "unavailable_defective", _ago(2), "แบตเสีย"),
    ])
    # eq2: pre-D41 receipt with no reason, then decommissioned.
    e2 = await _eq(db_session, 2, EquipmentStatus.DECOMMISSIONED)
    db_session.add_all([
        _receipt(e2, "TH-2", _ago(30)),
        _hist(e2, "borrowed_out", "unavailable_defective", _ago(30), "Returned as defective"),
        _hist(e2, "unavailable_defective", "decommissioned", _ago(20), "ซ่อมไม่คุ้ม"),
    ])
    # never defective, soft-deleted defective, voided-only
    await _eq(db_session, 3)
    e4 = await _eq(db_session, 4, EquipmentStatus.UNAVAILABLE_DEFECTIVE, deleted=True)
    db_session.add(_hist(e4, "available_at_pool", "unavailable_defective", _ago(1), "x"))
    e5 = await _eq(db_session, 5)
    db_session.add_all([
        _receipt(e5, "TH-5", _ago(3), "void", status=TransactionStatus.VOIDED),
        _hist(e5, "borrowed_out", "unavailable_defective", _ago(3), "Returned as defective: void"),
        _hist(e5, "unavailable_defective", "available_at_pool", _ago(3, -1), "Undo receipt"),
    ])
    await db_session.commit()

    r = await client.get(URL, headers=await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["total"] == 3
    manual, fixed, decom = body["items"]  # newest start first
    assert manual["bcm_code"] == "BCM-DH-1" and manual["defect_source"] == "manual"
    assert manual["ongoing"] and manual["end_kind"] == "ongoing" and manual["ended_at"] is None
    assert manual["defect_reason"] == "แบตเสีย" and manual["duration_days"] == 2
    assert fixed["defect_source"] == "receipt" and fixed["transaction_no"] == "TH-1"
    assert fixed["defect_reason"] == "จอแตก" and fixed["marked_by"] == "สมชาย"
    assert fixed["receipt_ward"] == "Ward B" and fixed["dispatch_ward"] == "Ward A"
    assert fixed["end_kind"] == "usable" and fixed["fix_note"] == "เปลี่ยนจอแล้ว" and not fixed["ongoing"]
    assert fixed["duration_days"] == 6
    assert decom["bcm_code"] == "BCM-DH-2" and decom["end_kind"] == "decommissioned"
    assert decom["defect_reason"] is None and decom["fix_note"] == "ซ่อมไม่คุ้ม" and decom["duration_days"] == 10
    assert HN_TOKEN not in r.text and not any("hn" in k.lower() for k in fixed)


async def test_filters_and_per_device(client, seeded_users, db_session):
    cat, other = EquipmentCategory(name="Pump"), EquipmentCategory(name="Monitor")
    db_session.add_all([cat, other])
    await db_session.flush()
    e1 = await _eq(db_session, 1, EquipmentStatus.UNAVAILABLE_DEFECTIVE, cat)
    e2 = await _eq(db_session, 2, EquipmentStatus.UNAVAILABLE_DEFECTIVE, other)
    db_session.add_all([
        _hist(e1, "available_at_pool", "unavailable_defective", _ago(20), "a"),
        _hist(e2, "available_at_pool", "unavailable_defective", _ago(5), "b"),
    ])
    await db_session.commit()
    h = await _auth_headers(client, ROLE_ADMINISTRATOR)
    assert (await client.get(URL, headers=h, params={"category_id": str(cat.id)})).json()["total"] == 1
    assert (await client.get(URL, headers=h, params={"bcm": "dh-2"})).json()["items"][0]["bcm_code"] == "BCM-DH-2"
    assert (await client.get(URL, headers=h, params={"equipment_id": str(e1.id)})).json()["total"] == 1
    d = lambda n: (_ago(n)).astimezone().date().isoformat()  # noqa: E731
    r = await client.get(URL, headers=h, params={"date_from": d(7), "date_to": d(1)})
    assert [i["bcm_code"] for i in r.json()["items"]] == ["BCM-DH-2"]
    bad = await client.get(URL, headers=h, params={"date_from": d(1), "date_to": d(7)})
    assert bad.status_code == 422 or bad.status_code == 400


async def test_roles(client, seeded_users, db_session):
    assert (await client.get(URL, headers=await _auth_headers(client, ROLE_READ_ONLY))).status_code == 403
    assert (await client.get(URL, headers=await _auth_headers(client, ROLE_ADMINISTRATOR))).status_code == 200
    assert (await client.get(URL)).status_code == 401


async def test_backdated_receipt_is_one_episode_with_real_reason(client, seeded_users, db_session):
    e = await _eq(db_session, 1, EquipmentStatus.UNAVAILABLE_DEFECTIVE)
    db_session.add_all([
        _receipt(e, "TH-B", _ago(5), "สายชาร์จขาด"),  # offline/legacy: returned_at a day before the history row
        _hist(e, "borrowed_out", "unavailable_defective", _ago(4), "Returned as defective: สายชาร์จขาด"),
    ])
    await db_session.commit()
    r = await client.get(URL, headers=await _auth_headers(client, ROLE_ADMINISTRATOR))
    items = r.json()["items"]
    assert len(items) == 1
    assert items[0]["defect_source"] == "receipt" and items[0]["defect_reason"] == "สายชาร์จขาด"
    assert items[0]["transaction_no"] == "TH-B" and items[0]["ongoing"]


async def test_two_separate_episodes_on_one_device(client, seeded_users, db_session):
    e = await _eq(db_session, 1, EquipmentStatus.AVAILABLE_AT_POOL)
    db_session.add_all([
        _receipt(e, "TH-1", _ago(20), "a"),
        _hist(e, "borrowed_out", "unavailable_defective", _ago(20), "Returned as defective: a"),
        _hist(e, "unavailable_defective", "available_at_pool", _ago(15), "fixed a"),
        _receipt(e, "TH-2", _ago(8), "b"),
        _hist(e, "borrowed_out", "unavailable_defective", _ago(8), "Returned as defective: b"),
        _hist(e, "unavailable_defective", "available_at_pool", _ago(6), "fixed b"),
    ])
    await db_session.commit()
    r = await client.get(URL, headers=await _auth_headers(client, ROLE_ADMINISTRATOR))
    newer, older = r.json()["items"]
    assert (newer["transaction_no"], newer["fix_note"], newer["duration_days"]) == ("TH-2", "fixed b", 2)
    assert (older["transaction_no"], older["fix_note"], older["duration_days"]) == ("TH-1", "fixed a", 5)


async def test_defective_receipt_then_undo_leaves_no_episode(client, seeded_users, db_session):
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    ward = (await client.post("/api/v1/wards", headers=admin, json={"code": "W-UN", "name": "W-UN"})).json()["id"]
    eq = (await client.post("/api/v1/equipment", headers=admin,
                            json={"asset_number": "AST-UN-1", "equipment_name": "Pump"})).json()["id"]
    tx = (await client.post("/api/v1/borrow", headers=staff,
                            json={"equipment_id": eq, "ward_id": ward, "dispatch_type": "on_demand"})).json()
    r = await client.post(f"/api/v1/return/{tx['id']}", headers=staff,
                          json={"receipt_outcome": "defective", "defect_reason": "จอแตก"})
    assert r.status_code == 200, r.text
    before = await client.get(URL, headers=staff, params={"equipment_id": eq})
    assert before.json()["total"] == 1
    undo = await client.post(f"/api/v1/transactions/{tx['id']}/undo", headers=staff)
    assert undo.status_code == 200, undo.text
    after = await client.get(URL, headers=staff, params={"equipment_id": eq})
    assert after.json()["total"] == 0


async def test_episode_ended_by_dispatch_while_defective(client, seeded_users, db_session):
    e = await _eq(db_session, 1, EquipmentStatus.ISSUED_TO_WARD)
    db_session.add_all([
        _hist(e, "available_at_pool", "unavailable_defective", _ago(5), "แบตเสีย"),
        _hist(e, "unavailable_defective", "issued_to_ward", _ago(3)),
    ])
    await db_session.commit()
    r = await client.get(URL, headers=await _auth_headers(client, ROLE_ADMINISTRATOR))
    [item] = r.json()["items"]
    assert item["end_kind"] == "dispatched" and not item["ongoing"] and item["duration_days"] == 2
