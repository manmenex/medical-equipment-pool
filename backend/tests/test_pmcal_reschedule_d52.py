"""D52 (PM/CAL PR4): reschedules -- validation, latest wins, history, cancel, roles. SQLite."""
from datetime import date, datetime, timezone

import pytest

from app.models.nsmart_register import NsmartPmcalJob
from app.models.pmcal import PmcalReschedule
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio


@pytest.fixture
async def job(db_session):
    j = NsmartPmcalJob(job_key="PM:1:1", kind="PM", work_order="1", item_no="1", bcm_code="B-1", bcm_key="b-1",
                       plan_date=date(2026, 12, 1), pmcal_year=2026, synced_at=datetime.now(timezone.utc))
    db_session.add(j)
    await db_session.commit()
    return j


@pytest.fixture
async def headers(client, seeded_users):
    return {r: await _auth_headers(client, r) for r in (ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY)}


def _url(job):
    return f"/api/v1/pmcal/jobs/{job.id}/reschedules"


async def test_validation(client, headers, job):
    h = headers[ROLE_EQUIPMENT_POOL_STAFF]
    bad = [
        {"new_date": "2026-12-20", "reason": "weather"},             # unknown reason
        {"new_date": "2026-12-20", "reason": "other"},               # other without note
        {"new_date": "2026-12-20", "reason": "other", "note": "  "},  # blank note
        {"reason": "bme"},                                           # no date
        {"new_date": "1990-01-01", "reason": "bme"},                 # out of range
        {"new_date": "2026-12-20", "new_time": "25:00", "reason": "bme"},
        {"new_date": "2026-12-20", "reason": "bme", "note": "x" * 501},
    ]
    for body in bad:
        assert (await client.post(_url(job), json=body, headers=h)).status_code == 422, body
    r = await client.post(_url(job), json={"new_date": "2026-12-20", "reason": "other", "note": " รอคิว "}, headers=h)
    assert r.status_code == 201
    assert r.json()[0]["note"] == "รอคิว"
    missing = "/api/v1/pmcal/jobs/00000000-0000-0000-0000-000000000000/reschedules"
    assert (await client.post(missing, json={"new_date": "2026-12-20", "reason": "bme"}, headers=h)).status_code == 404


async def test_latest_wins_history_and_list(client, headers, job):
    h = headers[ROLE_ADMINISTRATOR]
    await client.post(_url(job), json={"new_date": "2026-12-10", "reason": "vendor"}, headers=h)
    r = await client.post(_url(job), json={"new_date": "2026-12-20", "new_time": "09:30", "reason": "department"},
                          headers=h)
    hist = r.json()
    assert [x["new_date"] for x in hist] == ["2026-12-20", "2026-12-10"]
    assert [x["current"] for x in hist] == [True, False]
    assert hist[0]["new_time"] == "09:30:00" and hist[0]["created_by_name"]
    page = (await client.get("/api/v1/pmcal/jobs", headers=headers[ROLE_READ_ONLY])).json()
    item = page["items"][0]
    assert item["reschedule"] == {"new_date": "2026-12-20", "new_time": "09:30:00", "reason": "department"}
    assert item["reschedule_count"] == 2
    assert item["plan_date"] == "2026-12-01"  # the N Smart plan date is unchanged


async def test_cancel_falls_back_and_is_never_deleted(client, headers, job, db_session):
    h = headers[ROLE_EQUIPMENT_POOL_STAFF]
    await client.post(_url(job), json={"new_date": "2026-12-10", "reason": "bme"}, headers=h)
    hist = (await client.post(_url(job), json={"new_date": "2026-12-20", "reason": "no_po"}, headers=h)).json()
    latest = hist[0]["id"]
    r = await client.post(f"/api/v1/pmcal/reschedules/{latest}/cancel", headers=h)
    assert r.status_code == 200
    hist = r.json()
    assert hist[0]["cancelled_at"] and hist[0]["cancelled_by_name"] and not hist[0]["current"]
    assert hist[1]["current"] and hist[1]["new_date"] == "2026-12-10"
    again = await client.post(f"/api/v1/pmcal/reschedules/{latest}/cancel", headers=h)
    assert again.status_code == 409
    await client.post(f"/api/v1/pmcal/reschedules/{hist[1]['id']}/cancel", headers=h)
    item = (await client.get("/api/v1/pmcal/jobs", headers=h)).json()["items"][0]
    assert item["reschedule"] is None and item["reschedule_count"] == 2
    from sqlalchemy import func, select
    assert (await db_session.execute(select(func.count()).select_from(PmcalReschedule))).scalar_one() == 2
    nf = "/api/v1/pmcal/reschedules/00000000-0000-0000-0000-000000000000/cancel"
    assert (await client.post(nf, headers=h)).status_code == 404


async def test_roles(client, headers, job):
    ro = headers[ROLE_READ_ONLY]
    body = {"new_date": "2026-12-20", "reason": "bme"}
    assert (await client.post(_url(job), json=body, headers=ro)).status_code == 403
    assert (await client.get(_url(job), headers=ro)).status_code == 200
    assert (await client.post(_url(job), json=body)).status_code == 401
    hist = (await client.post(_url(job), json=body, headers=headers[ROLE_ADMINISTRATOR])).json()
    assert (await client.post(f"/api/v1/pmcal/reschedules/{hist[0]['id']}/cancel", headers=ro)).status_code == 403


async def test_history_survives_a_resync(client, headers, job, db_session):
    h = headers[ROLE_ADMINISTRATOR]
    await client.post(_url(job), json={"new_date": "2026-12-20", "reason": "not_found"}, headers=h)
    # The worker may delete and re-insert the mirror row; the job_key stays the same.
    await db_session.delete(job)
    await db_session.commit()
    j2 = NsmartPmcalJob(job_key="PM:1:1", kind="PM", work_order="1", item_no="1", pmcal_year=2026,
                        synced_at=datetime.now(timezone.utc))
    db_session.add(j2)
    await db_session.commit()
    hist = (await client.get(f"/api/v1/pmcal/jobs/{j2.id}/reschedules", headers=h)).json()
    assert len(hist) == 1 and hist[0]["reason"] == "not_found"


async def test_overdue_counts_from_the_reschedule_date(client, headers, job, monkeypatch):
    """Owner 2026-12-21: a rescheduled job is overdue/due by its latest reschedule date."""
    from app.services import pmcal_service

    monkeypatch.setattr(pmcal_service, "today_bkk", lambda: date(2026, 12, 15))
    h = headers[ROLE_ADMINISTRATOR]

    async def state():
        page = (await client.get("/api/v1/pmcal/jobs", headers=h)).json()
        summ = (await client.get("/api/v1/pmcal/summary", headers=h)).json()["kinds"][0]
        return page["items"][0]["state"], summ["overdue"], summ["due"], summ["due_this_month"]

    assert await state() == ("overdue", 1, 0, 0)  # plan 2026-12-01 < today
    hist = (await client.post(_url(job), json={"new_date": "2026-12-20", "reason": "bme"}, headers=h)).json()
    assert await state() == ("due", 0, 1, 1)
    only = (await client.get("/api/v1/pmcal/jobs?state=due", headers=h)).json()
    assert only["total"] == 1
    await client.post(_url(job), json={"new_date": "2026-12-10", "reason": "vendor"}, headers=h)
    assert await state() == ("overdue", 1, 0, 0)  # latest wins
    latest = (await client.get(_url(job), headers=h)).json()[0]["id"]
    await client.post(f"/api/v1/pmcal/reschedules/{latest}/cancel", headers=h)
    assert await state() == ("due", 0, 1, 1)  # back to the 2026-12-20 reschedule
    await client.post(f"/api/v1/pmcal/reschedules/{hist[0]['id']}/cancel", headers=h)
    assert await state() == ("overdue", 1, 0, 0)  # no reschedule left: N Smart plan date
