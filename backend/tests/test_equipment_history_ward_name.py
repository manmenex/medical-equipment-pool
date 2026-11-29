import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import update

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


async def _issued_wards(client, headers, eq_id):
    rows = (await client.get(f"/api/v1/equipment/{eq_id}/history", headers=headers)).json()
    rows = sorted(rows, key=lambda r: r["changed_at"])
    assert all(r["ward_name"] is None for r in rows if r["to_status"] != "issued_to_ward")
    return [r["ward_name"] for r in rows if r["to_status"] == "issued_to_ward"]


async def test_return_then_dispatch_elsewhere_labels_each_row(client, seeded_users):
    headers, eq = await _setup(client, "AST-HW-1")
    wa = await _create_ward(client, headers, "W-HW-A", "Ward Alpha")
    wb = await _create_ward(client, headers, "W-HW-B", "Ward Beta")
    t1 = await _dispatch(client, headers, eq, wa)
    r = await client.post(f"/api/v1/return/{t1['id']}", headers=headers, json={"receipt_outcome": "usable"})
    assert r.status_code == 200, r.text
    await _dispatch(client, headers, eq, wb)
    assert await _issued_wards(client, headers, eq) == ["Ward Alpha", "Ward Beta"]


async def test_redispatch_to_different_ward(client, seeded_users):
    headers, eq = await _setup(client, "AST-HW-2")
    wa = await _create_ward(client, headers, "W-HW-C", "Ward Gamma")
    wb = await _create_ward(client, headers, "W-HW-D", "Ward Delta")
    await _dispatch(client, headers, eq, wa)
    await _dispatch(client, headers, eq, wb, acknowledge_status_warning=True)
    assert await _issued_wards(client, headers, eq) == ["Ward Gamma", "Ward Delta"]


async def test_void_then_dispatch_again(client, seeded_users):
    headers, eq = await _setup(client, "AST-HW-3")
    wa = await _create_ward(client, headers, "W-HW-E", "Ward Epsilon")
    wb = await _create_ward(client, headers, "W-HW-F", "Ward Zeta")
    t1 = await _dispatch(client, headers, eq, wa)
    v = await client.post(f"/api/v1/transactions/{t1['id']}/void", headers=headers, json={"reason": "wrong item"})
    assert v.status_code == 200, v.text
    await _dispatch(client, headers, eq, wb)
    assert await _issued_wards(client, headers, eq) == ["Ward Epsilon", "Ward Zeta"]


async def test_backdated_dispatch_does_not_take_later_ward(client, seeded_users, db_session):
    headers, eq = await _setup(client, "AST-HW-4")
    wy = await _create_ward(client, headers, "W-HW-Y", "Ward Y")
    wx = await _create_ward(client, headers, "W-HW-X", "Ward X")
    ty = await _dispatch(client, headers, eq, wy)
    r = await client.post(f"/api/v1/return/{ty['id']}", headers=headers, json={"receipt_outcome": "usable"})
    assert r.status_code == 200, r.text
    await _dispatch(client, headers, eq, wx)
    # Y's dispatch was inserted first but is business-dated far in the future
    # of X's; insertion order, not borrowed_at, must decide the pairing.
    await db_session.execute(
        update(BorrowTransaction)
        .where(BorrowTransaction.id == uuid.UUID(ty["id"]))
        .values(borrowed_at=datetime.now(timezone.utc) + timedelta(days=1))
    )
    await db_session.commit()
    assert await _issued_wards(client, headers, eq) == ["Ward Y", "Ward X"]
