import pytest

from tests.conftest import auth_headers

URL = "/api/v1/version"


@pytest.mark.asyncio
async def test_version_requires_login(client):
    assert (await client.get(URL)).status_code in (401, 403)


@pytest.mark.asyncio
async def test_version_reports_build_info(client, seeded_users, monkeypatch):
    monkeypatch.setenv("APP_VERSION", "abc1234def5678abc1234def5678abc1234def56")
    monkeypatch.setenv("APP_BUILD_TIME", "2026-12-02T03:04:05Z")
    r = await client.get(URL, headers=await auth_headers(client))
    assert r.status_code == 200
    assert r.json() == {
        "version": "abc1234def5678abc1234def5678abc1234def56",
        "build_time": "2026-12-02T03:04:05Z",
    }


@pytest.mark.asyncio
async def test_version_falls_back_to_dev(client, seeded_users, monkeypatch):
    monkeypatch.delenv("APP_VERSION", raising=False)
    monkeypatch.delenv("APP_BUILD_TIME", raising=False)
    r = await client.get(URL, headers=await auth_headers(client))
    assert r.json() == {"version": "dev", "build_time": ""}
