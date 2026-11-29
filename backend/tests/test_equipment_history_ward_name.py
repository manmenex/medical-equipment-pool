import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import delete, select, update

from app.models.equipment import EquipmentStatusHistory
from app.models.transaction import BorrowTransaction
from app.models.user import ROLE_ADMINISTRATOR
from tests.conftest import auth_headers as _auth_headers
from tests.conftest import create_ward as _create_ward

pytestmark = pytest.mark.asyncio


async def _setup(client, asset):
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    created = await client.post(
        "/api/v1/equipment", headers=headers, json={"asset_number": asset, "equipment_name": "Test Pump"}
    )
    assert created.status_code == 201, created.text
    return headers, created.json()["id"]


async def _dispatch(client, headers, eq_id, ward_id, **extra):
    r = await client.post(
        "/api/v1/borrow",
        headers=headers,
        json={"equipment_id": eq_id, "ward_id": ward_id, "dispatch_type": "on_demand", **extra},
    )
    assert r.status_code == 201, r.text
    return r.json()


async def _spread(db_session, eq, *, drop_first_issued_row=False):
    """Space timestamps 60 s apart (SQLite created_at is second-granular and
    tests run in milliseconds): each non-correction issued row and its
    dispatch transaction (paired newest-first) share one instant."""
    base = datetime.now(timezone.utc) - timedelta(days=1)
    eid = uuid.UUID(eq)
    hist = (
        await db_session.execute(
            select(EquipmentStatusHistory)
            .where(EquipmentStatusHistory.equipment_id == eid)
            .order_by(EquipmentStatusHistory.changed_at)
        )
    ).scalars().all()
    if drop_first_issued_row:
        first = next(h for h in hist if h.to_status == "issued_to_ward")
        await db_session.execute(delete(EquipmentStatusHistory).where(EquipmentStatusHistory.id == first.id))
        hist = [h for h in hist if h.id != first.id]
    for k, h in enumerate(hist):
        h.changed_at = base + timedelta(minutes=k)
    disp = [h for h in hist if h.to_status == "issued_to_ward" and not (h.reason or "").startswith("Correction:")]
    txs = (
        await db_session.execute(
            select(BorrowTransaction)
            .where(BorrowTransaction.equipment_id == eid)
            .order_by(BorrowTransaction.transaction_no)
        )
    ).scalars().all()
    for j, tx in enumerate(reversed(txs)):
        tx.created_at = disp[-1 - j].changed_at if j < len(disp) else base - timedelta(days=1)
    await db_session.commit()


async def _issued_wards(client, headers, eq_id):
    rows = (await client.get(f"/api/v1/equipment/{eq_id}/history", headers=headers)).json()
    rows = sorted(rows, key=lambda r: r["changed_at"])
    assert all(r["ward_name"] is None for r in rows if r["to_status"] != "issued_to_ward")
    return [r["ward_name"] for r in rows if r["to_status"] == "issued_to_ward"]


async def test_real_timestamps_without_spread_label_the_dispatch_row(client, seeded_users):
    headers, eq = await _setup(client, "AST-HW-REAL")
    ward = await _create_ward(client, headers, "W-HW-REAL", "Ward Real")
    await _dispatch(client, headers, eq, ward)
    assert await _issued_wards(client, headers, eq) == ["Ward Real"]


async def test_return_then_dispatch_elsewhere_labels_each_row(client, seeded_users, db_session):
    headers, eq = await _setup(client, "AST-HW-1")
    wa = await _create_ward(client, headers, "W-HW-A", "Ward Alpha")
    wb = await _create_ward(client, headers, "W-HW-B", "Ward Beta")
    t1 = await _dispatch(client, headers, eq, wa)
    r = await client.post(f"/api/v1/return/{t1['id']}", headers=headers, json={"receipt_outcome": "usable"})
    assert r.status_code == 200, r.text
    await _dispatch(client, headers, eq, wb)
    await _spread(db_session, eq)
    assert await _issued_wards(client, headers, eq) == ["Ward Alpha", "Ward Beta"]


async def test_redispatch_to_different_ward(client, seeded_users, db_session):
    headers, eq = await _setup(client, "AST-HW-2")
    wa = await _create_ward(client, headers, "W-HW-C", "Ward Gamma")
    wb = await _create_ward(client, headers, "W-HW-D", "Ward Delta")
    await _dispatch(client, headers, eq, wa)
    await _dispatch(client, headers, eq, wb, acknowledge_status_warning=True)
    await _spread(db_session, eq)
    assert await _issued_wards(client, headers, eq) == ["Ward Gamma", "Ward Delta"]


async def test_void_then_dispatch_again(client, seeded_users, db_session):
    headers, eq = await _setup(client, "AST-HW-3")
    wa = await _create_ward(client, headers, "W-HW-E", "Ward Epsilon")
    wb = await _create_ward(client, headers, "W-HW-F", "Ward Zeta")
    t1 = await _dispatch(client, headers, eq, wa)
    v = await client.post(f"/api/v1/transactions/{t1['id']}/void", headers=headers, json={"reason": "wrong item"})
    assert v.status_code == 200, v.text
    await _dispatch(client, headers, eq, wb)
    await _spread(db_session, eq)
    assert await _issued_wards(client, headers, eq) == ["Ward Epsilon", "Ward Zeta"]


async def test_undone_receipt_row_is_null_and_older_rows_keep_wards(client, seeded_users, db_session):
    headers, eq = await _setup(client, "AST-HW-5")
    wa = await _create_ward(client, headers, "W-HW-G", "Ward Eta")
    wb = await _create_ward(client, headers, "W-HW-H", "Ward Theta")
    t1 = await _dispatch(client, headers, eq, wa)
    r = await client.post(f"/api/v1/return/{t1['id']}", headers=headers, json={"receipt_outcome": "usable"})
    assert r.status_code == 200, r.text
    t2 = await _dispatch(client, headers, eq, wb)
    r = await client.post(f"/api/v1/return/{t2['id']}", headers=headers, json={"receipt_outcome": "usable"})
    assert r.status_code == 200, r.text
    v = await client.post(f"/api/v1/transactions/{t2['id']}/void", headers=headers, json={"reason": "wrong"})
    assert v.status_code == 200, v.text
    await _spread(db_session, eq)
    rows = (await client.get(f"/api/v1/equipment/{eq}/history", headers=headers)).json()
    assert any((r["reason"] or "").startswith("Correction:") and r["to_status"] == "issued_to_ward" for r in rows)
    assert await _issued_wards(client, headers, eq) == ["Ward Eta", "Ward Theta", None]


async def test_transaction_without_history_row(client, seeded_users, db_session):
    headers, eq = await _setup(client, "AST-HW-6")
    wa = await _create_ward(client, headers, "W-HW-I", "Ward Iota")
    wb = await _create_ward(client, headers, "W-HW-J", "Ward Kappa")
    t1 = await _dispatch(client, headers, eq, wa)
    r = await client.post(f"/api/v1/return/{t1['id']}", headers=headers, json={"receipt_outcome": "usable"})
    assert r.status_code == 200, r.text
    await _dispatch(client, headers, eq, wb)
    await _spread(db_session, eq, drop_first_issued_row=True)
    assert await _issued_wards(client, headers, eq) == ["Ward Kappa"]


async def test_backdated_dispatch_does_not_take_later_ward(client, seeded_users, db_session):
    headers, eq = await _setup(client, "AST-HW-4")
    wy = await _create_ward(client, headers, "W-HW-Y", "Ward Y")
    wx = await _create_ward(client, headers, "W-HW-X", "Ward X")
    ty = await _dispatch(client, headers, eq, wy)
    r = await client.post(f"/api/v1/return/{ty['id']}", headers=headers, json={"receipt_outcome": "usable"})
    assert r.status_code == 200, r.text
    await _dispatch(client, headers, eq, wx)
    await _spread(db_session, eq)
    # Y's business time is later than X's; created_at, not borrowed_at, decides.
    await db_session.execute(
        update(BorrowTransaction)
        .where(BorrowTransaction.id == uuid.UUID(ty["id"]))
        .values(borrowed_at=datetime.now(timezone.utc) + timedelta(days=1))
    )
    await db_session.commit()
    assert await _issued_wards(client, headers, eq) == ["Ward Y", "Ward X"]
