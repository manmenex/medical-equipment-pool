"""Request timing middleware, rolling stats and the admin-only /admin/perf endpoint."""

import logging
import re
import uuid

import pytest

from app.core import perf
from app.core.config import settings
from app.core.perf import PerfStats
from tests.conftest import auth_headers

STAFF_ROLE = "equipment_pool_staff"


@pytest.fixture(autouse=True)
def _fresh_stats():
    perf.perf_stats.reset()
    yield
    perf.perf_stats.reset()


def test_percentiles_nearest_rank_and_window():
    s = PerfStats(window=5)
    for ms in (1000, 10, 20, 30, 40, 50):  # 1000 falls out of the window of 5
        s.record("GET", "/x", ms, 2, 4.0)
    (row,) = s.snapshot()
    assert row["count"] == 5
    assert row["p50_ms"] == 30
    assert row["p95_ms"] == 50
    assert row["max_ms"] == 50
    assert row["db_queries_avg"] == 2
    assert row["db_ms_avg"] == 4


def test_snapshot_slowest_first():
    s = PerfStats()
    s.record("GET", "/fast", 5, 0, 0)
    s.record("GET", "/slow", 500, 0, 0)
    assert [r["route"] for r in s.snapshot()] == ["/slow", "/fast"]


async def test_server_timing_header_and_db_counts(client, seeded_users):
    headers = await auth_headers(client)
    perf.perf_stats.reset()
    resp = await client.get("/api/v1/auth/me", headers=headers)
    assert resp.status_code == 200
    assert re.fullmatch(r"app;dur=\d+\.\d(, db;dur=\d+\.\d)?", resp.headers["server-timing"])
    assert "db;dur=" in resp.headers["server-timing"]  # auth ran queries
    row = next(r for r in perf.perf_stats.snapshot() if r["route"].endswith("/me"))
    assert row["db_queries_avg"] >= 1


async def test_unmatched_path_not_used_as_key(client, seeded_users):
    secret = f"/api/v1/nope/{uuid.uuid4()}?hn=1234567"
    resp = await client.get(secret)
    assert resp.status_code == 404
    assert "server-timing" in resp.headers
    routes = {r["route"] for r in perf.perf_stats.snapshot()}
    assert "unmatched" in routes
    assert not any("nope" in r or "hn" in r for r in routes)


async def test_slow_request_logs_template_only(client, seeded_users, caplog, monkeypatch):
    headers = await auth_headers(client)
    monkeypatch.setattr(settings, "SLOW_REQUEST_THRESHOLD_MS", 0)
    eid = uuid.uuid4()
    caplog.clear()
    with caplog.at_level(logging.WARNING, logger="app.perf"):
        resp = await client.get(f"/api/v1/equipment/{eid}?hn=9999999&q=secret", headers=headers)
    assert resp.status_code == 404
    recs = [r for r in caplog.records if r.name == "app.perf"]
    assert recs and recs[-1].levelno == logging.WARNING
    r = recs[-1]
    assert (r.http_method, r.http_route, r.http_status) == ("GET", "/equipment/{equipment_id}", 404)
    text = " ".join(str(v) for v in vars(r).values())
    assert str(eid) not in text and "9999999" not in text and "secret" not in text


async def test_no_warning_below_threshold(client, seeded_users, caplog, monkeypatch):
    monkeypatch.setattr(settings, "SLOW_REQUEST_THRESHOLD_MS", 10_000_000)
    caplog.clear()
    with caplog.at_level(logging.WARNING, logger="app.perf"):
        await client.get("/api/v1/auth/me")
    assert not [r for r in caplog.records if r.name == "app.perf"]


async def test_perf_endpoint_admin_only(client, seeded_users):
    admin = await auth_headers(client)
    staff = await auth_headers(client, STAFF_ROLE)
    assert (await client.get("/api/v1/admin/perf")).status_code in (401, 403)
    assert (await client.get("/api/v1/admin/perf", headers=staff)).status_code == 403
    resp = await client.get("/api/v1/admin/perf", headers=admin)
    assert resp.status_code == 200
    body = resp.json()
    assert body["window"] == 500
    assert body["slow_threshold_ms"] == settings.SLOW_REQUEST_THRESHOLD_MS
    assert body["routes"], "earlier requests should be recorded"
    assert {"method", "route", "count", "p50_ms", "p95_ms", "max_ms", "db_queries_avg", "db_ms_avg"} <= set(
        body["routes"][0]
    )
    p95s = [r["p95_ms"] for r in body["routes"]]
    assert p95s == sorted(p95s, reverse=True)
