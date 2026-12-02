"""D35: N Smart per-type loan counts reported by the external tool and used by the
Standby summary (LINE text + Excel). SQLite."""
import io
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from openpyxl import load_workbook
from sqlalchemy import select

from app.models.export import NsmartTypeCount
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF
from app.services import standby_summary_service as svc
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio

URL = "/api/v1/export/type-counts"
COUNTS = [
    {"type": "PNEUMATIC PUMP", "total": 35, "available": 3, "lent": 32},
    {"type": " alarms,  occupancy, BED ", "total": 53, "available": 20, "lent": 33},
]


async def _key(client, admin, **scopes):
    r = await client.post("/api/v1/export-keys", headers=admin, json={"name": "k", **scopes})
    assert r.status_code == 201, r.text
    return {"X-API-Key": r.json()["key"]}


@pytest.fixture
async def ctx(client, seeded_users):
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)
    return {
        "admin": admin,
        "staff": await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF),
        "key": await _key(client, admin, scope_keying_report=True),
        "plain": await _key(client, admin),
    }


def _now():
    return datetime.now(timezone.utc)


async def test_scope_validation_and_replace(client, ctx, db_session):
    body = {"counts": COUNTS, "reported_at": _now().isoformat()}
    assert (await client.post(URL, headers=ctx["plain"], json=body)).status_code == 403
    assert (await client.post(URL, json=body)).status_code == 401
    assert (await client.post(URL, headers=ctx["admin"], json=body)).status_code == 401
    bad = [
        {**body, "extra": 1},
        {"counts": [{**COUNTS[0], "hn": "x"}], "reported_at": body["reported_at"]},
        {"counts": [{**COUNTS[0], "lent": -1}], "reported_at": body["reported_at"]},
        {"counts": COUNTS[:1] * 101, "reported_at": body["reported_at"]},
        {"counts": COUNTS, "reported_at": "nope"},
    ]
    for b in bad:
        assert (await client.post(URL, headers=ctx["key"], json=b)).status_code == 422
    r = await client.post(URL, headers=ctx["key"], json=body)
    assert r.status_code == 200 and r.json() == {"accepted": 2}
    r = await client.post(URL, headers=ctx["key"], json={"counts": COUNTS[:1], "reported_at": body["reported_at"]})
    assert r.json() == {"accepted": 1}
    rows = (await db_session.execute(select(NsmartTypeCount))).scalars().all()
    assert [x.equipment_type for x in rows] == ["PNEUMATIC PUMP"]  # replaced, not merged


async def test_reported_at_with_offset_is_normalised_to_utc(client, ctx, db_session):
    local = _now().astimezone(timezone(timedelta(hours=7)))
    r = await client.post(URL, headers=ctx["key"], json={"counts": COUNTS[:1], "reported_at": local.isoformat()})
    assert r.status_code == 200, r.text
    row = (await db_session.execute(select(NsmartTypeCount))).scalar_one()
    assert row.reported_at.utcoffset() == timedelta(0)
    assert abs(row.reported_at - local) < timedelta(seconds=1)
    naive = await client.post(URL, headers=ctx["key"], json={"counts": COUNTS[:1], "reported_at": "2026-12-02T07:15:00"})
    assert naive.status_code == 200


async def test_summary_and_text_use_fresh_snapshot_and_fall_back_when_stale(client, ctx, db_session):
    d = date(2026, 12, 2)
    at = svc.cutoff_instant(d, "day") + timedelta(minutes=10)  # 20:10 Bangkok
    local = at.astimezone(timezone(timedelta(hours=7))).isoformat()
    r = await client.post(URL, headers=ctx["key"], json={"counts": COUNTS, "reported_at": local})
    assert r.status_code == 200
    fresh = await svc.build_summary(db_session, d, "day", now=at + timedelta(minutes=30))
    assert fresh.pneumatic_in_use.system_value == 32
    assert [(ln.type, ln.value, ln.from_nsmart) for ln in fresh.loans] == [("Bed Alarms", 33, True)]
    text = svc.render_text(fresh)
    assert text.split("\n")[-2:] == ["Bed Alarms ⏩ : 33", "ตัวเลขจาก N Smart เวลา 20:10"]
    assert "เครื่องที่ใช้งานอยู่ ⏩ : 32" in text
    # Stale (> 1 h): own count, and the text says so.
    stale = await svc.build_summary(db_session, d, "day", now=at + timedelta(hours=1, minutes=1))
    assert stale.pneumatic_in_use.system_value == 0 and stale.nsmart_reported_at is None
    assert stale.nsmart_stale_at is not None
    assert all(not ln.from_nsmart for ln in stale.loans)
    t2 = svc.render_text(stale)
    assert t2.endswith("ตัวเลขจากระบบเอง (ไม่มีข้อมูล N Smart ที่ใหม่กว่า 1 ชม.)") and "Bed Alarms ⏩ : -" in t2
    # Same line skeleton either way.
    assert [x.split("⏩")[0] for x in text.split("\n")[:-1]] == [x.split("⏩")[0] for x in t2.split("\n")[:-1]]
    # A far past date is never filled from today's counts.
    old = await svc.build_summary(db_session, date(2026, 7, 28), "day", now=at)
    assert old.nsmart_reported_at is None


async def test_api_page_data_excel_and_edit_wins(client, ctx, db_session):
    today = datetime.now(ZoneInfo("Asia/Bangkok")).date()
    await client.post(URL, headers=ctx["key"], json={"counts": COUNTS, "reported_at": _now().isoformat()})
    cut = "day" if svc.cutoff_instant(today, "day") >= _now() - timedelta(hours=12) else "night"
    params = {"date": today.isoformat(), "cutoff": cut}
    j = (await client.get("/api/v1/standby-summary", headers=ctx["staff"], params=params)).json()
    assert j["nsmart"]["used"] is True and j["nsmart"]["source_text"].startswith("ตัวเลขจาก N Smart เวลา ")
    assert j["pneumatic"]["in_use"]["system_value"] == 32
    assert [(x["type"], x["value"]) for x in j["loans"]] == [("Bed Alarms", 33)]
    text = (await client.get("/api/v1/standby-summary/text", headers=ctx["staff"], params=params)).text
    assert "Bed Alarms ⏩ : 33" in text and "ตัวเลขจาก N Smart เวลา" in text
    r = await client.get("/api/v1/reports/daily-summary.xlsx", headers=ctx["staff"], params=params)
    wb = load_workbook(io.BytesIO(r.content))
    cells = [c.value for row in wb["รายงาน"].iter_rows() for c in row if c.value is not None]
    assert "Bed Alarms" in cells and 33 in cells and 32 in cells
    assert any(str(c).startswith("ตัวเลขจาก N Smart เวลา") for c in cells)
    assert [row[0].value for row in wb["ข้อความ LINE"].iter_rows()] == text.split("\n")
    await client.put(
        "/api/v1/standby-summary/overrides",
        headers=ctx["staff"],
        json={**params, "field_key": "pneumatic_in_use", "value": 30},
    )
    j = (await client.get("/api/v1/standby-summary", headers=ctx["staff"], params=params)).json()
    assert j["pneumatic"]["in_use"]["effective_value"] == 30 and j["pneumatic"]["in_use"]["system_value"] == 32


async def test_bed_alarms_own_count_fallback_from_matching_category(client, ctx, db_session):
    from app.models.equipment import Equipment, EquipmentStatus
    from app.models.master_data import EquipmentCategory
    from app.models.transaction import BorrowTransaction, TransactionStatus

    cat = EquipmentCategory(name="Alarms, Occupancy, Bed")
    db_session.add(cat)
    await db_session.flush()
    eq = Equipment(equipment_name="B1", bcm_code="BCM-D35-1", asset_number="AD35-1", category_id=cat.id,
                   status=EquipmentStatus.ISSUED_TO_WARD, created_at=datetime(2026, 1, 1, tzinfo=timezone.utc))
    db_session.add(eq)
    await db_session.flush()
    db_session.add(BorrowTransaction(transaction_no="TD35-1", equipment_id=eq.id, ward_id=None,
                                     borrowed_at=datetime(2026, 12, 1, 5, tzinfo=timezone.utc),
                                     status=TransactionStatus.OPEN, has_hn=False))
    await db_session.commit()
    s = await svc.build_summary(db_session, date(2026, 12, 2), "night")
    assert [(ln.type, ln.value, ln.from_nsmart) for ln in s.loans] == [("Bed Alarms", 1, False)]
    night = svc.render_text(s)
    day = svc.render_text(await svc.build_summary(db_session, date(2026, 12, 2), "day"))
    assert [x.split("⏩")[0] for x in night.split("\n")] and "Bed Alarms ⏩ : 1" in night
    assert len(night.split("\n")) == len(day.split("\n"))
