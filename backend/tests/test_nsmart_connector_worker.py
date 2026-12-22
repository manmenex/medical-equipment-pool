"""D52 (PM/CAL PR2): connector worker pass logic with a fake N Smart and a mock MEP API.
No network: N Smart is a fake source, the MEP API is an httpx.MockTransport. Every
payload sent is validated against the backend's own request schemas."""
import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.connector.config import BANGKOK, ConnectorConfigError, load_config
from app.connector.mep_client import MepClient
from app.connector.html_source import HtmlNsmartSource
from app.connector.nsmart_source import NsmartError
from app.connector.runner import run_pass
from app.schemas.export import NsmartDeviceBatch, NsmartFullSyncComplete
from app.schemas.nsmart_sync import FormOptionsIn, PmcalFullSyncComplete, PmcalJobBatch, SyncStatusIn

SCHEMAS = {
    ("POST", "/api/v1/export/nsmart-devices"): NsmartDeviceBatch,
    ("POST", "/api/v1/export/nsmart-devices/full-sync-complete"): NsmartFullSyncComplete,
    ("POST", "/api/v1/export/nsmart-pmcal"): PmcalJobBatch,
    ("POST", "/api/v1/export/nsmart-pmcal/full-sync-complete"): PmcalFullSyncComplete,
    ("PUT", "/api/v1/export/nsmart-form-options"): FormOptionsIn,
    ("POST", "/api/v1/export/nsmart-sync-status"): SyncStatusIn,
}


class FakeSource:
    year = 2026

    def __init__(self, devices=3, pm=2, cal=2, fail_at=None):
        self.devices, self.pm, self.cal, self.fail_at = devices, pm, cal, fail_at

    def login(self):
        if self.fail_at == "login":
            raise NsmartError("N Smart login failed")

    def iter_devices(self):
        for i in range(self.devices):
            if self.fail_at == "devices" and i == 2:
                raise NsmartError("N Smart page changed")
            yield {"bcm_code": f"BCM-{i}", "equipment_name": "Pump"}

    def iter_pmcal(self, kind):
        for i in range(self.pm if kind == "PM" else self.cal):
            if self.fail_at == kind and i == 1:
                raise NsmartError("timeout")
            yield {"kind": kind, "work_order": f"{100 + i}", "item_no": "1", "plan_date": "2026-12-20"}

    def form_options(self):
        return {"pm_close": {"result": ["ผ่าน", "ไม่ผ่าน"]}}

    def close(self):
        pass


@pytest.fixture
def api():
    calls = []

    def handler(request: httpx.Request):
        assert request.headers["X-API-Key"] == "mep_test"
        body = json.loads(request.content)
        SCHEMAS[(request.method, request.url.path)].model_validate(body)  # same contract as the server
        calls.append((request.method, request.url.path.removeprefix("/api/v1/export/"), body))
        if request.url.path.endswith("sync-status") or request.method == "PUT":
            return httpx.Response(204)
        return httpx.Response(200, json={"ok": True})

    client = MepClient("http://mep/api/v1", "mep_test", transport=httpx.MockTransport(handler))
    yield client, calls
    client.close()


def _paths(calls):
    return [p for _, p, _ in calls]


def _status(calls, job):
    return [b for _, p, b in calls if p == "nsmart-sync-status" and b["job"] == job][-1]


def test_full_pass_batches_completes_and_reports(api):
    mep, calls = api
    rep = run_pass(FakeSource(devices=5, pm=3, cal=1), mep, host="h", batch_size=2)
    assert rep.devices_ok and rep.pmcal_ok and rep.counts == {"devices": 5, "PM": 3, "CAL": 1}
    assert _paths(calls) == [
        "nsmart-devices", "nsmart-devices", "nsmart-devices", "nsmart-devices/full-sync-complete", "nsmart-sync-status",
        "nsmart-pmcal", "nsmart-pmcal", "nsmart-pmcal", "nsmart-pmcal/full-sync-complete",
        "nsmart-form-options", "nsmart-sync-status",
    ]
    device_ts = {b["synced_at"] for _, p, b in calls if p == "nsmart-devices"}
    assert len(device_ts) == 1  # one pass = one synced_at
    done = [b for _, p, b in calls if p == "nsmart-pmcal/full-sync-complete"][0]
    assert sorted(done["kinds"]) == ["CAL", "PM"]
    assert _status(calls, "pmcal")["ok"] is True and _status(calls, "pmcal")["counts"] == {"PM": 3, "CAL": 1}


def test_login_failure_sends_no_data_and_reports_both_jobs(api):
    mep, calls = api
    rep = run_pass(FakeSource(fail_at="login"), mep, host="h")
    assert not rep.devices_ok and not rep.pmcal_ok
    assert _paths(calls) == ["nsmart-sync-status", "nsmart-sync-status"]
    assert all(b["ok"] is False and b["error"] == "N Smart login failed" for _, _, b in calls)


def test_interrupted_device_read_never_marks_missing(api):
    mep, calls = api
    rep = run_pass(FakeSource(devices=5, fail_at="devices"), mep, host="h", batch_size=1)
    assert not rep.devices_ok and rep.pmcal_ok
    assert "nsmart-devices/full-sync-complete" not in _paths(calls)
    assert _status(calls, "devices")["error"] == "N Smart page changed"


def test_failed_cal_pass_prunes_pm_only(api):
    mep, calls = api
    rep = run_pass(FakeSource(pm=2, cal=3, fail_at="CAL"), mep, host="h")
    assert rep.devices_ok and not rep.pmcal_ok
    done = [b for _, p, b in calls if p == "nsmart-pmcal/full-sync-complete"]
    assert done[0]["kinds"] == ["PM"]
    st = _status(calls, "pmcal")
    assert st["ok"] is False and st["error"] == "CAL: timeout" and st["counts"] == {"PM": 2}


def test_mep_rejection_is_reported_without_raw_text():
    sent = []

    def handler(request):
        if request.url.path.endswith("sync-status"):
            sent.append(json.loads(request.content))
            return httpx.Response(204)
        return httpx.Response(422, text="secret page content")

    mep = MepClient("http://mep/api/v1", "k", transport=httpx.MockTransport(handler))
    run_pass(FakeSource(), mep, host="h")
    assert sent[0]["error"] == "ส่งข้อมูลเข้าระบบไม่สำเร็จ (HTTP 422)"
    assert "secret" not in json.dumps(sent)


ENV = {"MEP_API_URL": "http://backend:8000/api/v1/", "MEP_NSMART_API_KEY": "mep_x", "NSMART_BASE_URL": "https://ns",
       "NSMART_USERNAME": "central", "NSMART_PASSWORD": "pw-secret"}


def test_config_defaults_window_and_no_secret_in_repr():
    cfg = load_config({**ENV, "NSMART_CONNECTOR_ENABLED": "true"})
    assert cfg.enabled and cfg.mep_api_url == "http://backend:8000/api/v1"
    assert "pw-secret" not in repr(cfg) and "mep_x" not in repr(cfg)
    s = cfg.schedule
    mon_9 = datetime(2026, 12, 14, 9, 0, tzinfo=BANGKOK)    # Monday
    assert s.in_window(mon_9) and s.in_window(mon_9.astimezone(timezone.utc))
    assert not s.in_window(mon_9.replace(hour=19))
    assert not s.in_window(mon_9 + timedelta(days=6))        # Sunday
    assert not load_config(ENV).enabled                      # disabled by default
    assert cfg.verify_tls is True and cfg.pmcal_year >= 2026
    assert load_config({**ENV, "NSMART_VERIFY_TLS": "false", "NSMART_PMCAL_YEAR": "2027"}).pmcal_year == 2027


@pytest.mark.parametrize("bad", [
    {"NSMART_PASSWORD": ""}, {"NSMART_SYNC_DAYS": "7"}, {"NSMART_SYNC_DAYS": "0-7"}, {"NSMART_SYNC_DAYS": "a"}, {"NSMART_SYNC_INTERVAL_SECONDS": "60"},
    {"NSMART_SYNC_START": "8am"}, {"NSMART_PMCAL_YEAR": "26"},
])
def test_config_errors_are_fixed_text(bad):
    with pytest.raises(ConnectorConfigError) as e:
        load_config({**ENV, **bad})
    assert "pw-secret" not in str(e.value)


@pytest.mark.parametrize("text,days", [
    ("0-5", {0, 1, 2, 3, 4, 5}), ("0,1,2", {0, 1, 2}), ("0-2,5", {0, 1, 2, 5}), ("", {0, 1, 2, 3, 4, 5}),
])
def test_config_sync_days_ranges_and_lists(text, days):
    # Compose passes NSMART_SYNC_DAYS="0-5" by default (host .env usually unset).
    assert set(load_config({**ENV, "NSMART_SYNC_DAYS": text}).schedule.days) == days


@pytest.mark.parametrize("url", ["https://ns/DB01", "https://ns/DB01/", "https://ns/DB01/index.php", "https://ns/DB01/index.php/"])
def test_config_base_url_trims_login_page(url):
    assert load_config({**ENV, "NSMART_BASE_URL": url}).nsmart_base_url == "https://ns/DB01"


def test_kind_with_zero_lines_is_never_pruned(api):
    # Review of PR 399: an empty or changed page must not wipe a whole kind.
    mep, calls = api
    run_pass(FakeSource(cal=0), mep, host="t")
    done = [b for _, p, b in calls if p == "nsmart-pmcal/full-sync-complete"]
    assert done and done[0]["kinds"] == ["PM"] and done[0]["year"] == 2026
