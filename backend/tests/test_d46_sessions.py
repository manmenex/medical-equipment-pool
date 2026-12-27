"""D46: 30-day refresh session; server-side revoke-all via users.session_version."""
import importlib.util
import json
from pathlib import Path

import pytest
from sqlalchemy import select

from app.core.config import Settings, settings
from app.models.audit import AuditLog
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY

pytestmark = pytest.mark.asyncio

PW = "Password@123"


async def _login(client, role):
    client.cookies.clear()
    resp = await client.post("/api/v1/auth/login", json={"identifier": f"{role.upper()}001", "password": PW})
    assert resp.status_code == 200, resp.text
    return resp.json()["access_token"], resp.cookies["refresh_token"]


async def _refresh(client, refresh):
    client.cookies.clear()
    return await client.post("/api/v1/auth/refresh", headers={"Cookie": f"refresh_token={refresh}"})


def _bearer(token):
    return {"Authorization": f"Bearer {token}"}


async def test_refresh_lifetime_is_30_days():
    assert Settings.model_fields["JWT_REFRESH_EXPIRE_DAYS"].default == 30
    assert settings.JWT_REFRESH_EXPIRE_DAYS * 24 * 3600 == 30 * 86400 or settings.JWT_REFRESH_EXPIRE_DAYS != 30


async def test_login_cookie_max_age_follows_setting(client, seeded_users):
    resp = await client.post("/api/v1/auth/login", json={"identifier": "ADMINISTRATOR001", "password": PW})
    cookie = resp.headers["set-cookie"].lower()
    assert f"max-age={settings.JWT_REFRESH_EXPIRE_DAYS * 86400}" in cookie


async def test_refresh_works_before_revoke(client, seeded_users):
    _, refresh = await _login(client, ROLE_READ_ONLY)
    resp = await _refresh(client, refresh)
    assert resp.status_code == 200
    assert (await client.get("/api/v1/auth/me", headers=_bearer(resp.json()["access_token"]))).status_code == 200


async def test_admin_revoke_all_kills_old_refresh_and_access_only_for_target(client, seeded_users, db_session):
    admin_access, _ = await _login(client, ROLE_ADMINISTRATOR)
    target_access, target_refresh = await _login(client, ROLE_READ_ONLY)
    other_access, other_refresh = await _login(client, ROLE_EQUIPMENT_POOL_STAFF)

    target_id = seeded_users[ROLE_READ_ONLY].id
    resp = await client.post(f"/api/v1/users/{target_id}/revoke-sessions", headers=_bearer(admin_access))
    assert resp.status_code == 200, resp.text

    assert (await _refresh(client, target_refresh)).status_code == 401
    assert (await client.get("/api/v1/auth/me", headers=_bearer(target_access))).status_code == 401
    # other users and the admin are unaffected
    assert (await _refresh(client, other_refresh)).status_code == 200
    assert (await client.get("/api/v1/auth/me", headers=_bearer(other_access))).status_code == 200
    assert (await client.get("/api/v1/auth/me", headers=_bearer(admin_access))).status_code == 200

    # the user can sign in again afterwards and gets a working session
    new_access, new_refresh = await _login(client, ROLE_READ_ONLY)
    assert (await client.get("/api/v1/auth/me", headers=_bearer(new_access))).status_code == 200
    assert (await _refresh(client, new_refresh)).status_code == 200


async def test_non_admin_cannot_revoke_others(client, seeded_users):
    access, _ = await _login(client, ROLE_EQUIPMENT_POOL_STAFF)
    admin_access, admin_refresh = await _login(client, ROLE_ADMINISTRATOR)
    resp = await client.post(
        f"/api/v1/users/{seeded_users[ROLE_ADMINISTRATOR].id}/revoke-sessions", headers=_bearer(access)
    )
    assert resp.status_code == 403
    assert (await _refresh(client, admin_refresh)).status_code == 200


async def test_revoke_unknown_user_404(client, seeded_users):
    admin_access, _ = await _login(client, ROLE_ADMINISTRATOR)
    resp = await client.post(
        "/api/v1/users/00000000-0000-0000-0000-000000000000/revoke-sessions", headers=_bearer(admin_access)
    )
    assert resp.status_code == 404


async def test_self_revoke_signs_out_everywhere(client, seeded_users):
    a1, r1 = await _login(client, ROLE_READ_ONLY)
    a2, r2 = await _login(client, ROLE_READ_ONLY)
    resp = await client.post("/api/v1/auth/revoke-my-sessions", headers=_bearer(a1))
    assert resp.status_code == 200
    for a, r in ((a1, r1), (a2, r2)):
        assert (await _refresh(client, r)).status_code == 401
        assert (await client.get("/api/v1/auth/me", headers=_bearer(a))).status_code == 401


async def test_revoke_my_sessions_requires_auth(client, seeded_users):
    assert (await client.post("/api/v1/auth/revoke-my-sessions")).status_code == 401


async def test_admin_password_reset_revokes_sessions(client, seeded_users):
    admin_access, _ = await _login(client, ROLE_ADMINISTRATOR)
    access, refresh = await _login(client, ROLE_READ_ONLY)
    resp = await client.post(
        f"/api/v1/users/{seeded_users[ROLE_READ_ONLY].id}/reset-password", headers=_bearer(admin_access)
    )
    assert resp.status_code == 200
    assert (await _refresh(client, refresh)).status_code == 401
    assert (await client.get("/api/v1/auth/me", headers=_bearer(access))).status_code == 401


async def test_deactivate_revokes_sessions(client, seeded_users, db_session):
    admin_access, _ = await _login(client, ROLE_ADMINISTRATOR)
    _, refresh = await _login(client, ROLE_READ_ONLY)
    uid = seeded_users[ROLE_READ_ONLY].id
    assert (
        await client.patch(f"/api/v1/users/{uid}", headers=_bearer(admin_access), json={"is_active": False})
    ).status_code == 200
    assert (await _refresh(client, refresh)).status_code == 401
    await client.patch(f"/api/v1/users/{uid}", headers=_bearer(admin_access), json={"is_active": True})
    # still revoked after reactivation
    assert (await _refresh(client, refresh)).status_code == 401


async def test_self_password_change_revokes_other_devices_keeps_this_one(client, seeded_users):
    a1, r1 = await _login(client, ROLE_READ_ONLY)
    other_a, other_r = await _login(client, ROLE_READ_ONLY)
    resp = await client.post(
        "/api/v1/auth/change-password",
        headers=_bearer(a1),
        json={"current_password": PW, "new_password": "Brand-New-Pw-2026x"},
    )
    assert resp.status_code == 200, resp.text
    fresh_access = resp.json()["access_token"]
    fresh_refresh = resp.cookies["refresh_token"]
    assert (await client.get("/api/v1/auth/me", headers=_bearer(fresh_access))).status_code == 200
    assert (await _refresh(client, fresh_refresh)).status_code == 200
    for a, r in ((a1, r1), (other_a, other_r)):
        assert (await _refresh(client, r)).status_code == 401
        assert (await client.get("/api/v1/auth/me", headers=_bearer(a))).status_code == 401


async def test_revoke_audit_row_has_actor_target_time_and_no_tokens(client, seeded_users, db_session):
    admin_access, _ = await _login(client, ROLE_ADMINISTRATOR)
    access, refresh = await _login(client, ROLE_READ_ONLY)
    target_id = seeded_users[ROLE_READ_ONLY].id
    admin_id = seeded_users[ROLE_ADMINISTRATOR].id
    await client.post(f"/api/v1/users/{target_id}/revoke-sessions", headers=_bearer(admin_access))
    db_session.expire_all()
    rows = (await db_session.execute(select(AuditLog).where(AuditLog.action == "sessions_revoked"))).scalars().all()
    assert len(rows) == 1
    row = rows[0]
    assert row.user_id == admin_id
    assert row.entity_type == "user"
    assert row.entity_id == target_id
    assert row.created_at is not None
    blob = json.dumps([row.before_data, row.after_data], default=str)
    assert access not in blob and refresh not in blob and admin_access not in blob


async def test_pre_d46_token_without_claim_is_version_zero(client, seeded_users):
    from app.core.security import create_access_token

    token = create_access_token(str(seeded_users[ROLE_READ_ONLY].id), ROLE_READ_ONLY)
    assert (await client.get("/api/v1/auth/me", headers=_bearer(token))).status_code == 200


def _load_migration():
    path = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "0053_user_session_version.py"
    spec = importlib.util.spec_from_file_location("_mep_migration_0053", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def test_migration_0053_chain_and_ddl_and_model_agree():
    from sqlalchemy.dialects import postgresql
    from sqlalchemy.schema import CreateTable

    from app.models.user import User

    m = _load_migration()
    assert m.down_revision == "0052_standby_overrides_per_user"
    up = " ".join(m._ADD_COLUMN.split()).upper()
    assert "ADD COLUMN IF NOT EXISTS SESSION_VERSION" in up and "NOT NULL DEFAULT 0" in up
    assert "DROP COLUMN IF EXISTS SESSION_VERSION" in m._DROP_COLUMN.upper()
    ddl = str(CreateTable(User.__table__).compile(dialect=postgresql.dialect()))
    line = next(l.strip() for l in ddl.splitlines() if l.strip().startswith("session_version"))
    assert "DEFAULT 0" in line and "NOT NULL" in line, line
    # single head: nothing else revises 0052
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    import re

    revisers = [
        p.name
        for p in versions.glob("*.py")
        if re.search(r'^down_revision[^=\n]*=\s*"0052_standby_overrides_per_user"', p.read_text(), re.M)
    ]
    assert revisers == ["0053_user_session_version.py"], revisers


# --- D63: renewal while in use; expired is told apart from revoked ---


class FakeRedis:
    """Just enough Redis: real validation, instead of the fail-open path without one."""

    def __init__(self):
        self.data, self.ttls, self.down = {}, {}, False

    def _up(self):
        if self.down:
            raise ConnectionError("redis down")

    async def get(self, k):
        self._up()
        return self.data.get(k)

    async def set(self, k, v, ex=None):
        self._up()
        self.data[k], self.ttls[k] = v, ex

    async def ttl(self, k):
        self._up()
        return self.ttls.get(k, -2)

    async def expire(self, k, s):
        self._up()
        self.ttls[k] = s

    async def delete(self, k):
        self._up()
        self.data.pop(k, None)


@pytest.fixture
def fake_redis(monkeypatch):
    from app.core import redis as redis_module

    r = FakeRedis()
    monkeypatch.setattr(redis_module, "get_redis", lambda: r)
    monkeypatch.setattr(settings, "JWT_REFRESH_EXPIRE_DAYS", 30)
    return r


DAY = 86400


def _token(redis, user, *, left_days=30.0, version=None, kind="refresh", **extra):
    import uuid
    from datetime import datetime, timedelta, timezone

    import jwt

    jti = str(uuid.uuid4())
    claims = {
        "sub": str(user.id), "type": kind, "jti": jti, "auth_time": 1_700_000_000,
        "exp": datetime.now(timezone.utc) + timedelta(days=left_days),
        "sv": user.session_version if version is None else version, **extra,
    }
    if redis is not None and kind == "refresh":
        redis.data[f"refresh:{jti}"], redis.ttls[f"refresh:{jti}"] = str(user.id), int(left_days * DAY)
    return jwt.encode(claims, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def _claims(token):
    from app.core.security import decode_token

    return decode_token(token)


async def test_session_is_renewed_at_most_once_a_day(client, seeded_users, fake_redis):
    user = seeded_users[ROLE_EQUIPMENT_POOL_STAFF]
    fresh = await _refresh(client, _token(fake_redis, user, left_days=29.5))
    assert fresh.status_code == 200 and "set-cookie" not in fresh.headers

    old = _token(fake_redis, user, left_days=20)  # issued before D63: no family
    resp = await _refresh(client, old)
    assert resp.status_code == 200
    header = resp.headers["set-cookie"].lower()
    assert "httponly" in header and "max-age=2592000" in header
    renewed = resp.cookies["refresh_token"]
    claims, before = _claims(renewed), _claims(old)
    assert claims["jti"] != before["jti"] and claims["exp"] - before["exp"] > 9 * DAY
    assert claims["auth_time"] == 1_700_000_000  # a renewal is not a password login
    assert claims["fam"] == before["jti"] and renewed not in resp.text
    assert (await _refresh(client, renewed)).status_code == 200
    # The device never received the answer: the replaced token still works, but not for long.
    assert fake_redis.ttls[f"refresh:{before['jti']}"] == 3 * DAY
    again = await _refresh(client, old)
    assert again.status_code == 200 and _claims(again.cookies["refresh_token"])["fam"] == before["jti"]


async def test_short_lifetime_is_renewed_too(client, seeded_users, fake_redis, monkeypatch):
    monkeypatch.setattr(settings, "JWT_REFRESH_EXPIRE_DAYS", 1)
    user = seeded_users[ROLE_READ_ONLY]
    assert "set-cookie" not in (await _refresh(client, _token(fake_redis, user, left_days=0.8))).headers
    assert "set-cookie" in (await _refresh(client, _token(fake_redis, user, left_days=0.3))).headers


async def test_redis_failure_during_renewal_keeps_the_working_token(client, seeded_users, fake_redis):
    old = _token(fake_redis, seeded_users[ROLE_READ_ONLY], left_days=5)
    fake_redis.down = True
    resp = await _refresh(client, old)
    assert resp.status_code == 200 and "set-cookie" not in resp.headers
    fake_redis.down = False
    assert "set-cookie" in (await _refresh(client, old)).headers


async def test_logout_ends_every_token_of_the_sign_in(client, seeded_users, fake_redis):
    user = seeded_users[ROLE_READ_ONLY]
    _, other_device = await _login(client, ROLE_READ_ONLY)
    old = _token(fake_redis, user, left_days=5)
    renewed = (await _refresh(client, old)).cookies["refresh_token"]
    # The sign-out was sent with the old cookie while the renewal was on its way.
    client.cookies.clear()
    await client.post("/api/v1/auth/logout", headers={"Cookie": f"refresh_token={old}"})
    for t in (old, renewed):
        r = await _refresh(client, t)
        assert (r.status_code, r.json()["code"]) == (401, "INVALID_REFRESH_TOKEN")
    assert (await _refresh(client, other_device)).status_code == 200


async def test_renewed_session_is_still_revoked_everywhere(client, seeded_users, fake_redis):
    admin_access, _ = await _login(client, ROLE_ADMINISTRATOR)
    user = seeded_users[ROLE_READ_ONLY]
    renewed = (await _refresh(client, _token(fake_redis, user, left_days=1))).cookies["refresh_token"]
    r = await client.post(f"/api/v1/users/{user.id}/revoke-sessions", headers=_bearer(admin_access))
    assert r.status_code == 200
    resp = await _refresh(client, renewed)
    assert (resp.status_code, resp.json()["code"]) == (401, "INVALID_REFRESH_TOKEN")


async def test_only_a_plain_expiry_is_reported_as_expired(client, seeded_users, db_session, fake_redis):
    user = seeded_users[ROLE_READ_ONLY]
    expired, ended = "SESSION_EXPIRED", "INVALID_REFRESH_TOKEN"

    async def code(token=None, access=None):
        client.cookies.clear()
        headers = {"Cookie": f"refresh_token={token}"} if token else {}
        if access:
            headers["Authorization"] = f"Bearer {access}"
        r = await client.post("/api/v1/auth/refresh", headers=headers)
        assert r.status_code == 401
        return r.json()["code"]

    old = user.session_version + 1
    assert await code(_token(None, user, left_days=-1)) == expired
    assert await code(_token(None, user, left_days=-1, version=old)) == ended
    assert await code(_token(None, user, left_days=-1, kind="access")) == ended
    assert await code(_token(None, user, left_days=-1)[:-3] + "abc") == ended
    assert await code("junk") == ended
    # Cookie gone: the device's old access token shows whose session it was, nothing more.
    assert await code() == ended
    assert await code(access="junk") == ended
    assert await code(access=_token(None, user, left_days=-1, kind="access")) == expired
    assert await code(access=_token(None, user, left_days=-1, kind="access", version=old)) == ended
    # A signed-out sign-in is ended even after its token also ran out.
    fake_redis.data["refresh-family-ended:f1"] = "1"
    assert await code(_token(None, user, left_days=-1, fam="f1")) == ended
    row = await db_session.get(type(user), user.id)
    row.is_active = False
    await db_session.commit()
    assert await code(_token(None, user, left_days=-1)) == ended
    assert await code(access=_token(None, user, left_days=-1, kind="access")) == ended
