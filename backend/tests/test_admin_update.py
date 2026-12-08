import json

import pytest
from sqlalchemy import select

from app.core.config import settings
from app.models.audit import AuditLog
from app.models.user import ROLE_EQUIPMENT_POOL_STAFF
from tests.conftest import auth_headers

pytestmark = pytest.mark.asyncio
URL = "/api/v1/admin/update"
AV = "a" * 40
OLD = "b" * 40


@pytest.fixture
def ctl(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "UPDATE_CONTROL_DIR", str(tmp_path))
    monkeypatch.setenv("APP_VERSION", OLD)
    (tmp_path / "requests").mkdir()
    return tmp_path


def _put(ctl, name, obj):
    (ctl / name).write_text(json.dumps(obj), encoding="utf-8")


async def test_admin_only(client, seeded_users, ctl):
    staff = await auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    assert (await client.get(URL, headers=staff)).status_code == 403
    assert (await client.post(URL, headers=staff, json={"sha": AV})).status_code == 403
    assert (await client.get(URL)).status_code in (401, 403)


async def test_missing_folder_is_503(client, seeded_users, monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "UPDATE_CONTROL_DIR", str(tmp_path / "nope"))
    admin = await auth_headers(client)
    assert (await client.get(URL, headers=admin)).status_code == 503
    assert (await client.post(URL, headers=admin, json={"sha": AV})).status_code == 503


async def test_status_reads_and_scrubs(client, seeded_users, ctl):
    _put(ctl, "available.json", {"sha": AV, "checked_at": "2026-12-08T01:00:00Z"})
    _put(ctl, "status.json", {"state": "failed", "sha": OLD, "message": "boom token=abc123"})
    (ctl / "update.log").write_text("\n".join(f"line {i}" for i in range(150)) + "\nAuthorization: Bearer xyz\n")
    r = await client.get(URL, headers=await auth_headers(client))
    assert r.status_code == 200
    j = r.json()
    assert j["running_version"] == OLD
    assert j["available"]["sha"] == AV
    assert j["status"]["state"] == "failed"
    assert "abc123" not in j["status"]["message"]
    assert len(j["log"]) == 100
    assert "xyz" not in j["log"][-1]


async def test_request_happy_path_writes_file_and_audits(client, seeded_users, ctl, db_session):
    _put(ctl, "available.json", {"sha": AV, "checked_at": "x"})
    admin = await auth_headers(client)
    r = await client.post(URL, headers=admin, json={"sha": AV.upper()})
    assert r.status_code == 202, r.text
    assert r.json()["status"]["state"] == "queued"
    req = json.loads((ctl / "requests" / "request.json").read_text())
    assert req["sha"] == AV and req["requested_by_user_id"] and req["requested_at"]
    assert not [p for p in (ctl / "requests").iterdir() if p.name != "request.json"]
    logs = (await db_session.execute(select(AuditLog).where(AuditLog.entity_type == "system_update"))).scalars().all()
    assert len(logs) == 1 and logs[0].after_data == {"sha": AV}
    # A second request while the first is pending is refused.
    assert (await client.post(URL, headers=admin, json={"sha": AV})).status_code == 409


@pytest.mark.parametrize("sha", ["abc", "g" * 40, "c" * 40, "a" * 39])
async def test_request_sha_rejected(client, seeded_users, ctl, sha):
    _put(ctl, "available.json", {"sha": AV, "checked_at": "x"})
    r = await client.post(URL, headers=await auth_headers(client), json={"sha": sha})
    assert r.status_code in (400, 422)
    assert not (ctl / "requests" / "request.json").exists()


async def test_request_without_available_or_same_as_running(client, seeded_users, ctl):
    admin = await auth_headers(client)
    assert (await client.post(URL, headers=admin, json={"sha": AV})).status_code == 400
    _put(ctl, "available.json", {"sha": OLD, "checked_at": "x"})
    assert (await client.post(URL, headers=admin, json={"sha": OLD})).status_code == 400


async def test_request_refused_while_running(client, seeded_users, ctl):
    _put(ctl, "available.json", {"sha": AV, "checked_at": "x"})
    _put(ctl, "status.json", {"state": "running", "sha": AV})
    r = await client.post(URL, headers=await auth_headers(client), json={"sha": AV})
    assert r.status_code == 409
    assert not (ctl / "requests" / "request.json").exists()


async def test_missing_requests_folder_is_503(client, seeded_users, ctl):
    (ctl / "requests").rmdir()
    _put(ctl, "available.json", {"sha": AV, "checked_at": "x"})
    r = await client.post(URL, headers=await auth_headers(client), json={"sha": AV})
    assert r.status_code == 503
