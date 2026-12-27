"""GET /me/latest-job (Owner 2026-12-21): caller's own latest non-voided job in the current shift."""
from datetime import datetime, timedelta, timezone

import pytest

from app.api.v1 import me_latest_job
from app.models.equipment import Equipment, EquipmentStatus
from app.models.master_data import Ward
from app.models.transaction import BorrowTransaction, TransactionStatus
from app.models.user import ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio
URL = "/api/v1/me/latest-job"
BKK = timezone(timedelta(hours=7))
NOW = datetime(2026, 12, 9, 15, 0, tzinfo=BKK).astimezone(timezone.utc)  # Day shift 2026-12-09
_n = 0


def at(hour, minute=0, day=9):
    return datetime(2026, 12, day, hour, minute, tzinfo=BKK).astimezone(timezone.utc)


@pytest.fixture(autouse=True)
def _freeze(monkeypatch):
    monkeypatch.setattr(me_latest_job, "_now", lambda: NOW)


async def ward(db, name):
    w = Ward(code=name[:6], name=name)
    db.add(w)
    await db.flush()
    return w


async def tx(db, user, w, ts, *, kind="dispatch", status=TransactionStatus.CLOSED, contact=None, receipt_ward=None):
    global _n
    _n += 1
    e = Equipment(equipment_name=f"D{_n}", bcm_code=f"BCM-LJ-{_n}", asset_number=f"ALJ-{_n}",
                  status=EquipmentStatus.AVAILABLE_AT_POOL)
    db.add(e)
    await db.flush()
    kw = dict(transaction_no=f"TLJ-{_n}", equipment_id=e.id, status=status, ward_id=w.id, borrowed_at=ts)
    if kind == "dispatch":
        kw.update(borrower_user_id=user.id, dispatch_contact_name=contact)
    else:
        kw.update(borrowed_at=ts - timedelta(hours=1), returned_at=ts, received_by_user_id=user.id,
                  receipt_contact_name=contact, receipt_ward_id=receipt_ward.id if receipt_ward else None)
    db.add(BorrowTransaction(**kw))
    await db.flush()


async def get(client, kind, role=ROLE_EQUIPMENT_POOL_STAFF):
    return await client.get(URL, params={"kind": kind}, headers=await _auth_headers(client, role))


async def test_none_when_no_job(client, seeded_users):
    r = await get(client, "dispatch")
    assert r.status_code == 200 and r.json() is None


async def test_dispatch_latest_own_nonvoided_current_shift(client, db_session, seeded_users):
    u = seeded_users[ROLE_EQUIPMENT_POOL_STAFF]
    other = seeded_users[ROLE_READ_ONLY]
    a, b, c, d = [await ward(db_session, n) for n in ("Ward A1", "Ward B2", "Ward C3", "Ward D4")]
    await tx(db_session, u, a, at(9), contact="Old")
    await tx(db_session, u, b, at(10), contact="Nurse Som")
    await tx(db_session, u, c, at(11), contact="Voided", status=TransactionStatus.VOIDED)
    await tx(db_session, other, d, at(12), contact="Someone else")
    await tx(db_session, u, d, at(21, day=8), contact="Previous shift")
    await db_session.commit()
    r = await get(client, "dispatch")
    body = r.json()
    assert body["ward_name"] == "Ward B2" and body["contact_name"] == "Nurse Som"
    assert set(body) == {"ward_id", "ward_name", "contact_name", "at"}  # no HN / devices


async def test_receipt_uses_receipt_ward_else_dispatch_ward(client, db_session, seeded_users):
    u = seeded_users[ROLE_EQUIPMENT_POOL_STAFF]
    a, b = await ward(db_session, "Ward A1"), await ward(db_session, "Ward B2")
    await tx(db_session, u, a, at(10), kind="receipt", contact="Returner 1", receipt_ward=b)
    await db_session.commit()
    body = (await get(client, "receipt")).json()
    assert body["ward_name"] == "Ward B2" and body["contact_name"] == "Returner 1"
    await tx(db_session, u, a, at(11), kind="receipt", contact="Returner 2")
    await db_session.commit()
    body = (await get(client, "receipt")).json()
    assert body["ward_name"] == "Ward A1" and body["contact_name"] == "Returner 2"
    assert (await get(client, "dispatch")).json() is None


async def test_role_and_kind_validation(client, seeded_users):
    assert (await get(client, "dispatch", ROLE_READ_ONLY)).status_code == 403
    assert (await get(client, "x")).status_code == 422
