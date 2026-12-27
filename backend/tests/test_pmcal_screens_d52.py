"""D52 (PM/CAL PR3): read API over the PM/CAL mirror -- filters, paging,
derived state, summary, CSV export, roles. SQLite."""
import csv
import io
from datetime import date, datetime, timedelta, timezone

import pytest

from app.models.equipment import Equipment
from app.models.nsmart_register import NsmartPmcalJob
from app.models.user import (
    ROLE_ADMINISTRATOR,
    ROLE_EQUIPMENT_POOL_STAFF,
    ROLE_READ_ONLY,
)
from app.services import pmcal_service
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio

TODAY = date(2026, 12, 15)


@pytest.fixture(autouse=True)
def _fixed_today(monkeypatch):
    monkeypatch.setattr(pmcal_service, "today_bkk", lambda: TODAY)


def _job(kind, wo, *, plan=None, done=None, dept="ICU", bcm=None, year=2026, item="1", name="Pump"):
    return NsmartPmcalJob(job_key=f"{kind}:{wo}:{item}", kind=kind, work_order=wo, item_no=item,
                          bcm_code=bcm, bcm_key=bcm.lower() if bcm else None, equipment_name=name,
                          department=dept, plan_date=plan, complete_date=done, pmcal_year=year,
                          synced_at=datetime.now(timezone.utc))


@pytest.fixture
async def seeded(db_session):
    db_session.add_all([
        _job("PM", "1", plan=TODAY - timedelta(days=3), bcm="BCM-1"),                       # overdue
        _job("PM", "2", plan=TODAY + timedelta(days=3), dept="ER"),                           # due, this month
        _job("PM", "3", plan=TODAY - timedelta(days=30), done=TODAY - timedelta(days=29)),   # done
        _job("CAL", "4", plan=TODAY + timedelta(days=40), name="=HYPERLINK(1)"),             # due, next month
        _job("PM", "5", plan=date(2025, 6, 1), year=2025),                                    # other year, overdue
    ])
    await db_session.commit()


@pytest.fixture
async def headers(client, seeded_users):
    return {r: await _auth_headers(client, r) for r in (ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY)}


async def test_every_role_reads_and_anonymous_is_refused(client, headers, seeded):
    for h in headers.values():
        assert (await client.get("/api/v1/pmcal/jobs", headers=h)).status_code == 200
        assert (await client.get("/api/v1/pmcal/summary", headers=h)).status_code == 200
    assert (await client.get("/api/v1/pmcal/jobs")).status_code == 401


async def test_list_order_state_and_filters(client, headers, seeded):
    h = headers[ROLE_READ_ONLY]
    r = (await client.get("/api/v1/pmcal/jobs", headers=h)).json()
    assert r["total"] == 5
    assert [i["work_order"] for i in r["items"]] == ["5", "3", "1", "2", "4"]  # earliest plan first
    states = {i["work_order"]: i["state"] for i in r["items"]}
    assert states == {"1": "overdue", "2": "due", "3": "done", "4": "due", "5": "overdue"}

    async def wos(**params):
        res = await client.get("/api/v1/pmcal/jobs", headers=h, params=params)
        assert res.status_code == 200, res.text
        return sorted(i["work_order"] for i in res.json()["items"])

    assert await wos(kind="CAL") == ["4"]
    assert await wos(state="overdue", year=2026) == ["1"]
    assert await wos(department="ER") == ["2"]
    assert await wos(q="bcm-1") == ["1"]
    assert await wos(plan_from=str(TODAY), plan_to=str(TODAY + timedelta(days=10))) == ["2"]
    page = (await client.get("/api/v1/pmcal/jobs", headers=h, params={"limit": 2, "offset": 2})).json()
    assert page["total"] == 5 and [i["work_order"] for i in page["items"]] == ["1", "2"]


async def test_bad_filters_are_rejected(client, headers, seeded):
    h = headers[ROLE_READ_ONLY]
    for params in ({"kind": "X"}, {"state": "late"}, {"limit": 500}, {"year": 26},
                   {"plan_from": "2026-12-10", "plan_to": "2026-12-01"}):
        assert (await client.get("/api/v1/pmcal/jobs", headers=h, params=params)).status_code in (400, 422), params


async def test_pool_link_only_for_pool_devices(client, headers, seeded, db_session):
    eq = Equipment(bcm_code=" bcm-1 ", item_no="I-1", equipment_name="Pump", equipment_source="pool")
    db_session.add(eq)
    await db_session.commit()
    items = (await client.get("/api/v1/pmcal/jobs", headers=headers[ROLE_READ_ONLY], params={"q": "BCM-1"})).json()["items"]
    assert items[0]["pool_equipment_id"] == str(eq.id)


async def test_summary_counts_by_kind(client, headers, seeded):
    s = (await client.get("/api/v1/pmcal/summary", headers=headers[ROLE_READ_ONLY], params={"year": 2026})).json()
    pm, cal = s["kinds"]
    assert pm == {"kind": "PM", "total": 3, "done": 1, "overdue": 1, "due": 1, "due_this_month": 1}
    assert cal == {"kind": "CAL", "total": 1, "done": 0, "overdue": 0, "due": 1, "due_this_month": 0}
    assert s["departments"] == ["ER", "ICU"] and s["years"] == [2026, 2025]


async def test_csv_export_filtered_bom_and_formula_guard(client, headers, seeded):
    r = await client.get("/api/v1/pmcal/jobs/export", headers=headers[ROLE_READ_ONLY], params={"kind": "CAL"})
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    text = r.content.decode("utf-8")
    assert text.startswith("\ufeff")
    rows = list(csv.reader(io.StringIO(text.lstrip("\ufeff"))))
    assert len(rows) == 2 and rows[0][0] == "ประเภท"
    assert rows[1][4] == "'=HYPERLINK(1)"
    assert "HN" not in rows[0]  # the mirror holds no patient data


async def test_search_treats_like_wildcards_literally(client, headers, db_session):
    db_session.add_all([_job("PM", "10", bcm="A_1"), _job("PM", "11", bcm="AB1"), _job("PM", "12", bcm="A%1")])
    await db_session.commit()
    h = headers[ROLE_READ_ONLY]
    for q, want in (("a_1", ["10"]), ("a%1", ["12"])):
        items = (await client.get("/api/v1/pmcal/jobs", headers=h, params={"q": q})).json()["items"]
        assert sorted(i["work_order"] for i in items) == want, q


async def test_xlsx_export_is_text_only(client, headers, seeded):
    from openpyxl import load_workbook

    r = await client.get("/api/v1/pmcal/jobs/export?format=xlsx&year=2026", headers=headers[ROLE_READ_ONLY])
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("application/vnd.openxmlformats")
    ws = load_workbook(io.BytesIO(r.content)).active
    rows = list(ws.iter_rows(values_only=True))
    assert rows[0][0] == "ประเภท" and rows[0][-1] == "สถานะ (คำนวณ)"
    assert len(rows) == 1 + 4
    cells = [c for row in ws.iter_rows(min_row=2) for c in row]
    assert not [c for c in cells if c.data_type == "f"], {c.data_type for c in cells}  # never a formula
    assert any(c.value == "'=HYPERLINK(1)" for c in cells)
    assert "HN" not in " ".join(str(v) for v in rows[0])
    bad = await client.get("/api/v1/pmcal/jobs/export?format=pdf", headers=headers[ROLE_READ_ONLY])
    assert bad.status_code == 422


async def test_by_department_counts_follow_filters(client, headers, seeded):
    h = headers[ROLE_READ_ONLY]
    r = await client.get("/api/v1/pmcal/by-department?year=2026", headers=h)
    assert r.status_code == 200
    assert r.json() == [
        {"department": "ER", "total": 1, "done": 0, "overdue": 0, "due": 1},
        {"department": "ICU", "total": 3, "done": 1, "overdue": 1, "due": 1},
    ]
    r = await client.get("/api/v1/pmcal/by-department?year=2026&kind=PM&state=overdue", headers=h)
    assert r.json() == [{"department": "ICU", "total": 1, "done": 0, "overdue": 1, "due": 0}]
    assert (await client.get("/api/v1/pmcal/by-department")).status_code == 401


async def test_calendar_counts_per_day(client, headers, seeded):
    h = headers[ROLE_READ_ONLY]
    r = await client.get("/api/v1/pmcal/calendar?month=2026-12", headers=h)
    assert r.status_code == 200
    assert r.json() == [
        {"day": "2026-12-12", "kind": "PM", "total": 1, "done": 0, "overdue": 1, "due": 0},
        {"day": "2026-12-18", "kind": "PM", "total": 1, "done": 0, "overdue": 0, "due": 1},
    ]
    r = await client.get("/api/v1/pmcal/calendar?month=2027-01&kind=CAL", headers=h)
    assert [d["day"] for d in r.json()] == ["2027-01-24"]
    for bad in ("2026-13", "26-12"):
        assert (await client.get(f"/api/v1/pmcal/calendar?month={bad}", headers=h)).status_code == 422
    assert (await client.get("/api/v1/pmcal/calendar?month=1999-01", headers=h)).status_code == 400
    assert (await client.get("/api/v1/pmcal/calendar?month=2026-12")).status_code == 401
