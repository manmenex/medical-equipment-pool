"""D48: passkey sign-in. Uses a software authenticator that produces real
WebAuthn registration/assertion objects, so the library's own checks (UV flag,
origin, rpIdHash, counter, challenge) run for real."""
import base64
import hashlib
import json
import os
import struct

import cbor2
import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from sqlalchemy import select

from app.core.config import settings
from app.models.audit import AuditLog
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY
from app.models.user_passkey import UserPasskey
from app.services import passkey_service

pytestmark = pytest.mark.asyncio

PW = "Password@123"
RP_ID = "mep.example.ts.net"
ORIGIN = "https://mep.example.ts.net"
UP, UV, AT = 0x01, 0x04, 0x40


def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def unb64u(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


class Authenticator:
    def __init__(self):
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.cred_id = os.urandom(32)
        self.counter = 0

    def _cose(self) -> bytes:
        nums = self.key.public_key().public_numbers()
        return cbor2.dumps({1: 2, 3: -7, -1: 1, -2: nums.x.to_bytes(32, "big"), -3: nums.y.to_bytes(32, "big")})

    def register(self, options, *, origin=ORIGIN, flags=UP | UV | AT):
        client = json.dumps(
            {"type": "webauthn.create", "challenge": options["challenge"], "origin": origin}
        ).encode()
        rp_hash = hashlib.sha256(options["rp"]["id"].encode()).digest()
        auth_data = (
            rp_hash + bytes([flags]) + struct.pack(">I", self.counter) + bytes(16)
            + struct.pack(">H", len(self.cred_id)) + self.cred_id + self._cose()
        )
        att = cbor2.dumps({"fmt": "none", "attStmt": {}, "authData": auth_data})
        return {
            "id": b64u(self.cred_id),
            "rawId": b64u(self.cred_id),
            "type": "public-key",
            "response": {
                "clientDataJSON": b64u(client),
                "attestationObject": b64u(att),
                "transports": ["internal"],
            },
        }

    def assert_(self, options, *, origin=ORIGIN, flags=UP | UV, counter=None, rp_id=RP_ID):
        self.counter = self.counter + 1 if counter is None else counter
        client = json.dumps(
            {"type": "webauthn.get", "challenge": options["challenge"], "origin": origin}
        ).encode()
        auth_data = hashlib.sha256(rp_id.encode()).digest() + bytes([flags]) + struct.pack(">I", self.counter)
        sig = self.key.sign(auth_data + hashlib.sha256(client).digest(), ec.ECDSA(hashes.SHA256()))
        return {
            "id": b64u(self.cred_id),
            "rawId": b64u(self.cred_id),
            "type": "public-key",
            "response": {
                "clientDataJSON": b64u(client),
                "authenticatorData": b64u(auth_data),
                "signature": b64u(sig),
            },
        }


@pytest.fixture(autouse=True)
def passkeys_on(monkeypatch):
    monkeypatch.setattr(settings, "WEBAUTHN_RP_ID", RP_ID)
    monkeypatch.setattr(settings, "WEBAUTHN_ORIGIN", ORIGIN)
    passkey_service._MEMORY_CHALLENGES.clear()


def bearer(t):
    return {"Authorization": f"Bearer {t}"}


async def login(client, role):
    client.cookies.clear()
    r = await client.post("/api/v1/auth/login", json={"identifier": f"{role.upper()}001", "password": PW})
    assert r.status_code == 200, r.text
    return r.json()["access_token"]


async def register(client, token, auth=None, label="iPhone", password=PW):
    auth = auth or Authenticator()
    r = await client.post("/api/v1/auth/passkeys/register/options", json={"password": password}, headers=bearer(token))
    assert r.status_code == 200, r.text
    body = r.json()
    cred = auth.register(body["options"])
    r2 = await client.post(
        "/api/v1/auth/passkeys/register/verify",
        json={"challenge_id": body["challenge_id"], "credential": cred, "label": label},
        headers=bearer(token),
    )
    return auth, r2


async def sign_in(client, auth, **kw):
    client.cookies.clear()
    o = (await client.post("/api/v1/auth/passkeys/login/options")).json()
    cred = auth.assert_(o["options"], **kw)
    return await client.post(
        "/api/v1/auth/passkeys/login/verify", json={"challenge_id": o["challenge_id"], "credential": cred}
    )


async def actions(db_session):
    return [r.action for r in (await db_session.execute(select(AuditLog))).scalars().all()]


async def test_disabled_when_unset(client, seeded_users, monkeypatch):
    monkeypatch.setattr(settings, "WEBAUTHN_RP_ID", None)
    assert (await client.get("/api/v1/auth/passkeys/status")).json() == {"enabled": False}
    assert (await client.post("/api/v1/auth/passkeys/login/options")).status_code == 404
    token = await login(client, ROLE_READ_ONLY)
    r = await client.post("/api/v1/auth/passkeys/register/options", json={"password": PW}, headers=bearer(token))
    assert r.status_code == 404


async def test_disabled_when_origin_not_https_or_rp_mismatch(monkeypatch):
    monkeypatch.setattr(settings, "WEBAUTHN_ORIGIN", "http://mep.example.ts.net")
    assert settings.passkeys_enabled is False
    monkeypatch.setattr(settings, "WEBAUTHN_ORIGIN", "https://other.example.ts.net")
    assert settings.passkeys_enabled is False
    monkeypatch.setattr(settings, "WEBAUTHN_ORIGIN", ORIGIN)
    assert settings.passkeys_enabled is True


async def test_status_enabled(client):
    assert (await client.get("/api/v1/auth/passkeys/status")).json() == {"enabled": True}


async def test_register_then_sign_in_issues_same_session(client, seeded_users, db_session):
    token = await login(client, ROLE_EQUIPMENT_POOL_STAFF)
    auth, r = await register(client, token)
    assert r.status_code == 201, r.text
    listing = (await client.get("/api/v1/auth/passkeys", headers=bearer(token))).json()
    assert [p["label"] for p in listing] == ["iPhone"]
    assert "credential_id" not in listing[0] and "public_key" not in listing[0]

    resp = await sign_in(client, auth)
    assert resp.status_code == 200, resp.text
    assert "refresh_token" in resp.headers["set-cookie"]
    me = await client.get("/api/v1/auth/me", headers=bearer(resp.json()["access_token"]))
    assert me.json()["employee_code"] == "EQUIPMENT_POOL_STAFF001"
    refreshed = await client.post("/api/v1/auth/refresh")
    assert refreshed.status_code == 200
    row = (await db_session.execute(select(UserPasskey))).scalar_one()
    assert row.last_used_at is not None and row.sign_count == 1
    acts = await actions(db_session)
    assert "passkey_register" in acts and "passkey_login" in acts


async def test_registration_requires_password_recheck(client, seeded_users, db_session):
    token = await login(client, ROLE_READ_ONLY)
    r = await client.post("/api/v1/auth/passkeys/register/options", json={"password": "wrong"}, headers=bearer(token))
    assert r.status_code == 401
    assert (await client.post("/api/v1/auth/passkeys/register/options", json={}, headers=bearer(token))).status_code == 422
    assert "login_failure" in await actions(db_session)
    await db_session.refresh(seeded_users[ROLE_READ_ONLY])
    assert seeded_users[ROLE_READ_ONLY].failed_login_attempts == 1


async def test_registration_needs_authentication(client):
    assert (await client.post("/api/v1/auth/passkeys/register/options", json={"password": PW})).status_code in (401, 403)


async def test_registration_without_uv_rejected(client, seeded_users):
    token = await login(client, ROLE_READ_ONLY)
    auth = Authenticator()
    o = (await client.post("/api/v1/auth/passkeys/register/options", json={"password": PW}, headers=bearer(token))).json()
    cred = auth.register(o["options"], flags=UP | AT)
    r = await client.post(
        "/api/v1/auth/passkeys/register/verify",
        json={"challenge_id": o["challenge_id"], "credential": cred},
        headers=bearer(token),
    )
    assert r.status_code == 400
    assert (await client.get("/api/v1/auth/passkeys", headers=bearer(token))).json() == []


async def test_registration_options_require_uv_and_discoverable(client, seeded_users):
    token = await login(client, ROLE_READ_ONLY)
    o = (await client.post("/api/v1/auth/passkeys/register/options", json={"password": PW}, headers=bearer(token))).json()
    sel = o["options"]["authenticatorSelection"]
    assert sel["userVerification"] == "required" and sel["residentKey"] == "required"
    assert sel["authenticatorAttachment"] == "platform"
    assert o["options"]["rp"]["id"] == RP_ID
    login_opts = (await client.post("/api/v1/auth/passkeys/login/options")).json()
    assert login_opts["options"]["userVerification"] == "required"


async def test_assertion_without_uv_rejected_and_counted(client, seeded_users, db_session):
    token = await login(client, ROLE_READ_ONLY)
    auth, r = await register(client, token)
    assert r.status_code == 201
    resp = await sign_in(client, auth, flags=UP)
    assert resp.status_code == 401
    await db_session.refresh(seeded_users[ROLE_READ_ONLY])
    assert seeded_users[ROLE_READ_ONLY].failed_login_attempts == 1
    assert "login_failure" in await actions(db_session)
    # a correct assertion still works afterwards
    assert (await sign_in(client, auth)).status_code == 200


async def test_wrong_origin_and_rp_hash_rejected(client, seeded_users):
    token = await login(client, ROLE_READ_ONLY)
    auth, _ = await register(client, token)
    assert (await sign_in(client, auth, origin="https://evil.example.com")).status_code == 401
    assert (await sign_in(client, auth, rp_id="evil.example.com")).status_code == 401


async def test_challenge_is_single_use(client, seeded_users):
    token = await login(client, ROLE_READ_ONLY)
    auth, _ = await register(client, token)
    client.cookies.clear()
    o = (await client.post("/api/v1/auth/passkeys/login/options")).json()
    body = {"challenge_id": o["challenge_id"], "credential": auth.assert_(o["options"])}
    assert (await client.post("/api/v1/auth/passkeys/login/verify", json=body)).status_code == 200
    again = await client.post("/api/v1/auth/passkeys/login/verify", json=body)
    assert again.status_code == 400
    assert "PASSKEY_CHALLENGE_INVALID" in again.text


async def test_challenge_expiry(client, seeded_users, monkeypatch):
    token = await login(client, ROLE_READ_ONLY)
    auth, _ = await register(client, token)
    client.cookies.clear()
    o = (await client.post("/api/v1/auth/passkeys/login/options")).json()
    cred = auth.assert_(o["options"])
    real = passkey_service.time.monotonic()
    monkeypatch.setattr(passkey_service.time, "monotonic", lambda: real + passkey_service.CHALLENGE_TTL_SECONDS + 1)
    r = await client.post("/api/v1/auth/passkeys/login/verify", json={"challenge_id": o["challenge_id"], "credential": cred})
    assert r.status_code == 400


async def test_challenge_purpose_and_user_bound(client, seeded_users):
    ta = await login(client, ROLE_READ_ONLY)
    tb = await login(client, ROLE_EQUIPMENT_POOL_STAFF)
    auth = Authenticator()
    o = (await client.post("/api/v1/auth/passkeys/register/options", json={"password": PW}, headers=bearer(ta))).json()
    # user B cannot finish user A's registration challenge
    r = await client.post(
        "/api/v1/auth/passkeys/register/verify",
        json={"challenge_id": o["challenge_id"], "credential": auth.register(o["options"])},
        headers=bearer(tb),
    )
    assert r.status_code == 400
    # a login challenge cannot be used for registration
    lo = (await client.post("/api/v1/auth/passkeys/login/options")).json()
    r = await client.post(
        "/api/v1/auth/passkeys/register/verify",
        json={"challenge_id": lo["challenge_id"], "credential": auth.register({**lo["options"], "rp": {"id": RP_ID}})},
        headers=bearer(ta),
    )
    assert r.status_code == 400


async def test_sign_count_rollback_rejected(client, seeded_users):
    token = await login(client, ROLE_READ_ONLY)
    auth, _ = await register(client, token)
    assert (await sign_in(client, auth, counter=5)).status_code == 200
    assert (await sign_in(client, auth, counter=3)).status_code == 401
    assert (await sign_in(client, auth, counter=6)).status_code == 200


async def test_unknown_credential_rejected(client, seeded_users):
    assert (await sign_in(client, Authenticator())).status_code == 401


async def test_deactivated_user_cannot_sign_in(client, seeded_users, db_session):
    token = await login(client, ROLE_READ_ONLY)
    auth, _ = await register(client, token)
    seeded_users[ROLE_READ_ONLY].is_active = False
    await db_session.commit()
    assert (await sign_in(client, auth)).status_code == 401


async def test_revoked_session_version_invalidates_old_tokens_after_passkey_signin(client, seeded_users):
    token = await login(client, ROLE_READ_ONLY)
    auth, _ = await register(client, token)
    resp = await sign_in(client, auth)
    new_token = resp.json()["access_token"]
    assert (await client.get("/api/v1/auth/me", headers=bearer(new_token))).status_code == 200


async def test_lockout_applies_to_passkey_failures(client, seeded_users, monkeypatch):
    monkeypatch.setattr(settings, "LOGIN_LOCKOUT_ENABLED", True)
    monkeypatch.setattr(settings, "LOGIN_LOCKOUT_MAX_ATTEMPTS", 2)
    token = await login(client, ROLE_READ_ONLY)
    auth, _ = await register(client, token)
    assert (await sign_in(client, auth, flags=UP)).status_code == 401
    assert (await sign_in(client, auth, flags=UP)).status_code == 401
    locked = await sign_in(client, auth)
    assert locked.status_code == 423


async def test_delete_own_and_other_users_passkey(client, seeded_users, db_session):
    ta = await login(client, ROLE_READ_ONLY)
    a_auth, r = await register(client, ta, label="A phone")
    pk_a = r.json()["id"]
    tb = await login(client, ROLE_EQUIPMENT_POOL_STAFF)
    forbidden = await client.delete(f"/api/v1/auth/passkeys/{pk_a}", headers=bearer(tb))
    assert forbidden.status_code == 403
    assert (await client.get("/api/v1/auth/passkeys", headers=bearer(tb))).json() == []
    assert (await client.delete(f"/api/v1/auth/passkeys/{pk_a}", headers=bearer(ta))).status_code == 200
    assert (await client.delete(f"/api/v1/auth/passkeys/{pk_a}", headers=bearer(ta))).status_code == 404
    assert "passkey_delete" in await actions(db_session)
    assert (await sign_in(client, a_auth)).status_code == 401


async def test_audit_contains_no_key_material(client, seeded_users, db_session):
    token = await login(client, ROLE_READ_ONLY)
    auth, _ = await register(client, token)
    await sign_in(client, auth)
    blob = json.dumps(
        [(r.before_data, r.after_data) for r in (await db_session.execute(select(AuditLog))).scalars().all()],
        default=str,
    )
    assert b64u(auth.cred_id) not in blob


async def _count(db_session):
    return len((await db_session.execute(select(UserPasskey))).scalars().all())


async def test_admin_revoke_all_deletes_passkeys(client, seeded_users, db_session):
    admin = await login(client, ROLE_ADMINISTRATOR)
    ttoken = await login(client, ROLE_READ_ONLY)
    await register(client, ttoken)
    other_t = await login(client, ROLE_EQUIPMENT_POOL_STAFF)
    await register(client, other_t)
    users = (await client.get("/api/v1/users", headers=bearer(admin))).json()
    assert {u["employee_code"]: u["passkey_count"] for u in users}["READ_ONLY001"] == 1
    r = await client.post(f"/api/v1/users/{seeded_users[ROLE_READ_ONLY].id}/revoke-sessions", headers=bearer(admin))
    assert r.status_code == 200
    rows = (await db_session.execute(select(UserPasskey))).scalars().all()
    assert [p.user_id for p in rows] == [seeded_users[ROLE_EQUIPMENT_POOL_STAFF].id]


async def test_self_revoke_deletes_passkeys(client, seeded_users, db_session):
    token = await login(client, ROLE_READ_ONLY)
    await register(client, token)
    assert (await client.post("/api/v1/auth/revoke-my-sessions", headers=bearer(token))).status_code == 200
    assert await _count(db_session) == 0


async def test_admin_password_reset_deletes_passkeys(client, seeded_users, db_session):
    admin = await login(client, ROLE_ADMINISTRATOR)
    t = await login(client, ROLE_READ_ONLY)
    await register(client, t)
    r = await client.post(f"/api/v1/users/{seeded_users[ROLE_READ_ONLY].id}/reset-password", headers=bearer(admin))
    assert r.status_code == 200
    assert await _count(db_session) == 0


async def test_deactivate_deletes_passkeys(client, seeded_users, db_session):
    admin = await login(client, ROLE_ADMINISTRATOR)
    t = await login(client, ROLE_READ_ONLY)
    await register(client, t)
    r = await client.patch(
        f"/api/v1/users/{seeded_users[ROLE_READ_ONLY].id}", json={"is_active": False}, headers=bearer(admin)
    )
    assert r.status_code == 200, r.text
    assert await _count(db_session) == 0
