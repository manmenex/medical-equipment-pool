"""D52 (PM/CAL PR2): PM/CAL lines, form options and sync status from the connector worker. SQLite."""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.nsmart_register import NsmartFormOptions, NsmartPmcalJob
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio

JOBS = "/api/v1/export/nsmart-pmcal"
DONE = "/api/v1/export/nsmart-pmcal/full-sync-complete"
OPTS = "/api/v1/export/nsmart-form-options"
STATUS = "/api/v1/export/nsmart-sync-status"
READ_STATUS = "/api/v1/nsmart-sync/status"


def _now():
    return datetime.now(timezone.utc)


def _job(kind="PM", wo="1001", **kw):
    return {"kind": kind, "work_order": wo, "item_no": "1", **kw}


def _batch(*items, at=None):
    return {"synced_at": (at or _now()).isoformat(), "items": list(items)}


@pytest.fixture
async def ctx(client, seeded_users):
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)

    async def key(**scopes):
        r = await client.post("/api/v1/export-keys", headers=admin, json={"name": "k", **scopes})
        return {"X-API-Key": r.json()["key"]}

    return {"admin": admin, "staff": await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF),
            "ro": await _auth_headers(client, ROLE_READ_ONLY),
            "key": await key(scope_nsmart_sync=True), "keying": await key(scope_keying_report=True)}


async def test_every_worker_endpoint_needs_the_scope(client, ctx):
    calls = [
        ("post", JOBS, _batch(_job())),
        ("post", DONE, {"started_at": _now().isoformat(), "kinds": ["PM"], "year": 2026}),
        ("put", OPTS, {"form": "pm_close", "options": {}, "synced_at": _now().isoformat()}),
        ("post", STATUS, {"job": "pmcal", "ok": True, "started_at": _now().isoformat(),
                          "finished_at": _now().isoformat()}),
    ]
    for method, url, body in calls:
        assert (await getattr(client, method)(url, json=body)).status_code == 401, url
        assert (await getattr(client, method)(url, headers=ctx["admin"], json=body)).status_code == 401, url
        assert (await getattr(client, method)(url, headers=ctx["keying"], json=body)).status_code == 403, url
        assert (await getattr(client, method)(url, headers=ctx["key"], json=body)).status_code in (200, 204), url


async def test_pmcal_validation(client, ctx):
    bad = [
        _batch(_job(kind="REPAIR")),
        _batch(_job(hn="1234567")),
        _batch(_job(wo="")),
        _batch(_job(wo="10 01")),
        _batch(_job(plan_date="14/12/2026")),  # worker must send ISO dates
        _batch(_job(frequency_months=-1)),
        {**_batch(_job()), "synced_at": "2026-12-14T10:00:00"},
        _batch(*[_job(wo=str(i)) for i in range(2001)]),
    ]
    for b in bad:
        assert (await client.post(JOBS, headers=ctx["key"], json=b)).status_code == 422, b


async def test_pmcal_upsert_idempotent_and_keyed_by_kind_wo_item(client, ctx, db_session):
    first = _batch(_job("PM", "1001", bcm_code=" BCM-1 ", plan_date="2026-12-20", has_attachment=False),
                   _job("CAL", "1001"), _job("PM", "1001", item_no="2"))
    assert (await client.post(JOBS, headers=ctx["key"], json=first)).json() == {"inserted": 3, "updated": 0, "unchanged": 0}
    assert (await client.post(JOBS, headers=ctx["key"], json=first)).json() == {"inserted": 0, "updated": 0, "unchanged": 3}
    r = await client.post(JOBS, headers=ctx["key"], json=_batch(
        _job("PM", "1001", bcm_code="BCM-1", plan_date="2026-12-20", has_attachment=True, job_status="Closed")))
    assert r.json() == {"inserted": 0, "updated": 1, "unchanged": 0}
    row = (await db_session.execute(select(NsmartPmcalJob).where(NsmartPmcalJob.job_key == "PM:1001:1"))).scalar_one()
    assert (row.bcm_key, str(row.plan_date), row.has_attachment, row.job_status) == ("bcm-1", "2026-12-20", True, "Closed")


async def test_full_pass_prunes_only_completed_kinds(client, ctx, db_session):
    old = _now() - timedelta(hours=1)
    await client.post(JOBS, headers=ctx["key"], json=_batch(_job("PM", "1", pmcal_year=2026), _job("PM", "2", pmcal_year=2026),
                                                              _job("CAL", "3", pmcal_year=2026), at=old))
    t1 = _now()
    await client.post(JOBS, headers=ctx["key"], json=_batch(_job("PM", "1", pmcal_year=2026), at=t1))
    # Only PM finished; the CAL pass failed, so CAL line 3 must stay.
    r = await client.post(DONE, headers=ctx["key"], json={"started_at": t1.isoformat(), "kinds": ["PM"], "year": 2026})
    assert r.json() == {"removed": 1}
    keys = sorted(x.job_key for x in (await db_session.execute(select(NsmartPmcalJob))).scalars())
    assert keys == ["CAL:3:1", "PM:1:1"]


async def test_form_options_replace(client, ctx, db_session):
    at = _now().isoformat()
    await client.put(OPTS, headers=ctx["key"], json={"form": "pm_close", "options": {"result": ["ผ่าน", "ไม่ผ่าน"]}, "synced_at": at})
    await client.put(OPTS, headers=ctx["key"], json={"form": "pm_close", "options": {"result": ["ผ่าน"]}, "synced_at": at})
    row = (await db_session.execute(select(NsmartFormOptions))).scalar_one()
    assert row.options == {"result": ["ผ่าน"]}
    bad = {"form": "PM Close", "options": {}, "synced_at": at}
    assert (await client.put(OPTS, headers=ctx["key"], json=bad)).status_code == 422


async def test_failed_run_keeps_last_success_and_shows_error(client, ctx):
    assert (await client.get(READ_STATUS)).status_code == 401
    assert (await client.get(READ_STATUS, headers=ctx["key"])).status_code == 401
    empty = (await client.get(READ_STATUS, headers=ctx["ro"])).json()
    assert [(s["job"], s["last_ok"], s["stale"]) for s in empty] == [("devices", None, True), ("pmcal", None, True)]

    t0 = _now() - timedelta(minutes=10)
    ok = {"job": "pmcal", "ok": True, "started_at": t0.isoformat(), "finished_at": (t0 + timedelta(minutes=6)).isoformat(),
          "counts": {"PM": 120, "CAL": 40}, "host": "CES-BCM"}
    await client.post(STATUS, headers=ctx["key"], json=ok)
    t1 = _now()
    fail = {"job": "pmcal", "ok": False, "started_at": t1.isoformat(), "finished_at": t1.isoformat(),
            "error": "N Smart login failed"}
    await client.post(STATUS, headers=ctx["key"], json=fail)
    s = {x["job"]: x for x in (await client.get(READ_STATUS, headers=ctx["staff"])).json()}["pmcal"]
    assert s["last_ok"] is False and s["last_error"] == "N Smart login failed"
    assert s["counts"] == {"PM": 120, "CAL": 40} and s["last_success_at"] is not None and s["stale"] is False
    await client.post(STATUS, headers=ctx["key"], json=ok)
    s = {x["job"]: x for x in (await client.get(READ_STATUS, headers=ctx["staff"])).json()}["pmcal"]
    assert s["last_ok"] is True and s["last_error"] is None


async def test_status_goes_stale_after_three_hours(client, ctx):
    old = _now() - timedelta(hours=4)
    await client.post(STATUS, headers=ctx["key"], json={"job": "devices", "ok": True, "started_at": old.isoformat(),
                                                        "finished_at": old.isoformat()})
    s = {x["job"]: x for x in (await client.get(READ_STATUS, headers=ctx["staff"])).json()}["devices"]
    assert s["last_ok"] is True and s["stale"] is True


async def test_full_pass_prunes_only_the_year_it_read(client, ctx, db_session):
    # Review of PR 399: a 2027 pass must never remove 2026 lines.
    old = _now() - timedelta(hours=1)
    await client.post(JOBS, headers=ctx["key"], json=_batch(
        _job("PM", "1", pmcal_year=2026), _job("PM", "2", pmcal_year=2027), _job("PM", "3"), at=old))
    t1 = _now()
    await client.post(JOBS, headers=ctx["key"], json=_batch(_job("PM", "4", pmcal_year=2027), at=t1))
    r = await client.post(DONE, headers=ctx["key"], json={"started_at": t1.isoformat(), "kinds": ["PM"], "year": 2027})
    assert r.json() == {"removed": 1}
    keys = sorted(x.job_key for x in (await db_session.execute(select(NsmartPmcalJob))).scalars())
    assert keys == ["PM:1:1", "PM:3:1", "PM:4:1"]
