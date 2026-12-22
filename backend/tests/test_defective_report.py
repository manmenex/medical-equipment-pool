"""Read-only defective equipment list (/reports/defective)."""
from datetime import datetime, timedelta, timezone

import pytest

from app.models.equipment import Equipment, EquipmentStatus
from app.models.master_data import EquipmentCategory, Ward
from app.models.transaction import BorrowTransaction, TransactionStatus
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio
URL = "/api/v1/reports/defective"
HN_TOKEN = "gAAAAA-SECRET-HN-TOKEN"


async def _mk(db, n, *, status=EquipmentStatus.UNAVAILABLE_DEFECTIVE, category=None, days_ago=None,
              ward=None, receipt_ward=None, notes=None, label=None, extra_old=False):
    eq = Equipment(
        equipment_name=f"Dev{n}", bcm_code=f"BCM-DF-{n}", asset_number=f"ADF-{n}", status=status,
        brand="Acme", model="M1", category_id=category.id if category else None,
        created_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
    )
    db.add(eq)
    await db.flush()
    if extra_old:  # an older defective receipt that must not win
        db.add(BorrowTransaction(
            transaction_no=f"TDF-{n}-old", equipment_id=eq.id, status=TransactionStatus.CLOSED,
            condition_on_return="defective", notes="old note",
            borrowed_at=datetime.now(timezone.utc) - timedelta(days=60),
            returned_at=datetime.now(timezone.utc) - timedelta(days=50),
        ))
    if days_ago is not None:
        db.add(BorrowTransaction(
            transaction_no=f"TDF-{n}", equipment_id=eq.id, status=TransactionStatus.CLOSED,
            condition_on_return="defective", notes=notes, receipt_keyer_label=label,
            ward_id=ward.id if ward else None, receipt_ward_id=receipt_ward.id if receipt_ward else None,
            hn_ciphertext=HN_TOKEN, hn_recorded=True,
            borrowed_at=datetime.now(timezone.utc) - timedelta(days=days_ago + 1),
            returned_at=datetime.now(timezone.utc) - timedelta(days=days_ago, minutes=1),
        ))
    await db.flush()
    return eq


async def test_lists_only_defective_newest_first_with_receipt_fields(client, seeded_users, db_session):
    cat = EquipmentCategory(name="Pump")
    wa, wb = Ward(code="WA", name="Ward A"), Ward(code="WB", name="Ward B")
    db_session.add_all([cat, wa, wb])
    await db_session.flush()
    await _mk(db_session, 1, category=cat, days_ago=10, ward=wa, receipt_ward=wb, notes="leaks", label="สมชาย",
              extra_old=True)
    await _mk(db_session, 2, days_ago=3, ward=wa)  # receipt ward falls back to dispatch ward
    await _mk(db_session, 3)  # defective with no receipt: listed last, receipt fields empty
    await _mk(db_session, 4, status=EquipmentStatus.AVAILABLE_AT_POOL, days_ago=1, ward=wa)
    await _mk(db_session, 5, status=EquipmentStatus.DECOMMISSIONED, days_ago=1, ward=wa)
    await db_session.commit()
    r = await client.get(URL, headers=await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF))
    assert r.status_code == 200
    body = r.json()
    assert body["total"] == 3
    assert [i["bcm_code"] for i in body["items"]] == ["BCM-DF-2", "BCM-DF-1", "BCM-DF-3"]
    first, second, third = body["items"]
    assert first["receipt_ward"] == "Ward A" and first["dispatch_ward"] == "Ward A"
    assert second["receipt_ward"] == "Ward B" and second["dispatch_ward"] == "Ward A"
    assert second["notes"] == "leaks" and second["receiver"] == "สมชาย"
    assert second["transaction_no"] == "TDF-1"  # newest defective receipt, not the old one
    assert second["category"] == "Pump" and second["brand"] == "Acme" and second["model"] == "M1"
    assert second["days_since"] == 10 and first["days_since"] == 3
    assert third["transaction_no"] is None and third["received_at"] is None and third["days_since"] is None
    assert third["receipt_ward"] is None
    assert HN_TOKEN not in r.text and not any("hn" in k.lower() for k in second)


async def test_category_filter_and_roles(client, seeded_users, db_session):
    cat = EquipmentCategory(name="Pump")
    other = EquipmentCategory(name="Monitor")
    db_session.add_all([cat, other])
    await db_session.flush()
    await _mk(db_session, 1, category=cat, days_ago=2)
    await _mk(db_session, 2, category=other, days_ago=2)
    await db_session.commit()
    h = await _auth_headers(client, ROLE_ADMINISTRATOR)
    r = await client.get(URL, headers=h, params={"category_id": str(cat.id)})
    assert [i["bcm_code"] for i in r.json()["items"]] == ["BCM-DF-1"]
    assert (await client.get(URL, headers=h, params={"category_id": "nope"})).status_code in (400, 422)
    assert (await client.get(URL, headers=await _auth_headers(client, ROLE_READ_ONLY))).status_code == 403
    assert (await client.get(URL)).status_code in (401, 403)
