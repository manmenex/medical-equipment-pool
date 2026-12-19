import uuid

import pytest
from sqlalchemy import select

from app.models.audit import AuditLog
from app.models.user import ROLE_ADMINISTRATOR, ROLE_READ_ONLY, User
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio


# ---------------------------------------------------------------------------
# Roadmap PR14A (Backend Audit 4.1): PATCH nullable-field correctness for
# users -- full_name and is_active are `nullable=False` in the database
# (app.models.user.User) and must reject an explicit null rather than
# silently discard it; phone is nullable and must actually clear.
# ---------------------------------------------------------------------------


async def _create_user(client, headers, employee_code: str) -> dict:
    resp = await client.post(
        "/api/v1/users",
        headers=headers,
        json={
            "employee_code": employee_code,
            "full_name": "Original Name",
            "email": f"{employee_code.lower()}@mep-hospital-test.dev",
            "password": "Password@123",
            "role_name": ROLE_READ_ONLY,
            "phone": "0800000000",
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_update_user_can_clear_nullable_phone(client, seeded_users, db_session):
    """Proves persisted state actually changed -- HTTP 200 alone is
    insufficient, since the pre-PR14A implementation (`if data.get("phone")
    is not None: ...`) silently kept the old phone value and still
    returned 200. `UserOut` never serializes `phone` (see
    app.schemas.master_data.UserOut), so persistence is verified by
    re-reading the row directly, plus the audit row's `after` payload."""
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    created = await _create_user(client, headers, "PR14A-USR-0001")
    user_id = uuid.UUID(created["id"])

    before = await db_session.get(User, user_id)
    assert before.phone == "0800000000"

    resp = await client.patch(f"/api/v1/users/{created['id']}", headers=headers, json={"phone": None})
    assert resp.status_code == 200, resp.text

    db_session.expire_all()
    after = await db_session.get(User, user_id)
    assert after.phone is None, "phone must actually be cleared in the database, not just report HTTP 200"

    result = await db_session.execute(
        select(AuditLog).where(
            AuditLog.action == "update",
            AuditLog.entity_type == "user",
            AuditLog.entity_id == user_id,
        )
    )
    audit_rows = result.scalars().all()
    assert len(audit_rows) == 1
    assert audit_rows[0].after_data["phone"] is None, "the audit row must record after.phone = null"


async def test_update_user_rejects_null_full_name_with_no_audit_event(client, seeded_users, db_session):
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    created = await _create_user(client, headers, "PR14A-USR-0002")

    resp = await client.patch(
        f"/api/v1/users/{created['id']}", headers=headers, json={"full_name": None}
    )
    assert resp.status_code == 400, resp.text
    assert resp.json()["code"] == "INVALID_INPUT"

    list_resp = await client.get("/api/v1/users", headers=headers)
    target = next(u for u in list_resp.json() if u["id"] == created["id"])
    assert target["full_name"] == "Original Name"

    result = await db_session.execute(
        select(AuditLog).where(
            AuditLog.action == "update",
            AuditLog.entity_type == "user",
        )
    )
    rows = [r for r in result.scalars().all() if str(r.entity_id) == created["id"]]
    assert rows == [], "a rejected request must produce no audit event"


async def test_update_user_rejects_null_is_active(client, seeded_users):
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    created = await _create_user(client, headers, "PR14A-USR-0003")

    resp = await client.patch(
        f"/api/v1/users/{created['id']}", headers=headers, json={"is_active": None}
    )
    assert resp.status_code == 400, resp.text
    assert resp.json()["code"] == "INVALID_INPUT"


async def test_update_user_still_accepts_a_nonnull_full_name_change(client, seeded_users):
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    created = await _create_user(client, headers, "PR14A-USR-0004")

    resp = await client.patch(
        f"/api/v1/users/{created['id']}", headers=headers, json={"full_name": "New Name"}
    )
    assert resp.status_code == 200, resp.text


# ---------------------------------------------------------------------------
# Optional email (Owner request 2026-11-29)
# ---------------------------------------------------------------------------


async def _post_user(client, headers, code, **extra):
    body = {
        "employee_code": code,
        "full_name": "No Mail",
        "password": "Password@123",
        "role_name": ROLE_READ_ONLY,
        **extra,
    }
    return await client.post("/api/v1/users", headers=headers, json=body)


async def test_create_user_without_email(client, seeded_users):
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    resp = await _post_user(client, headers, "NOMAIL-1")
    assert resp.status_code == 201, resp.text
    assert resp.json()["email"] is None


async def test_two_users_without_email_and_blank_is_null(client, seeded_users, db_session):
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    assert (await _post_user(client, headers, "NOMAIL-2", email=None)).status_code == 201
    r = await _post_user(client, headers, "NOMAIL-3", email="   ")
    assert r.status_code == 201, r.text
    assert r.json()["email"] is None
    row = (await db_session.execute(select(User).where(User.employee_code == "NOMAIL-3"))).scalar_one()
    assert row.email is None


async def test_login_by_employee_code_without_email(client, seeded_users):
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    assert (await _post_user(client, headers, "NOMAIL-4")).status_code == 201
    resp = await client.post("/api/v1/auth/login", json={"identifier": "NOMAIL-4", "password": "Password@123"})
    assert resp.status_code == 200, resp.text
    # A user WITH an email still logs in by email.
    await _post_user(client, headers, "WITHMAIL-1", email="wm@mep-hospital-test.dev")
    resp = await client.post(
        "/api/v1/auth/login", json={"identifier": "wm@mep-hospital-test.dev", "password": "Password@123"}
    )
    assert resp.status_code == 200, resp.text


@pytest.mark.parametrize("bad", ["not-an-email", "a@b", "a b@c.com", "@x.com"])
async def test_invalid_email_still_rejected(client, seeded_users, bad):
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    resp = await _post_user(client, headers, "BADMAIL-1", email=bad)
    assert resp.status_code in (400, 422), resp.text


async def test_update_user_can_clear_and_set_email(client, seeded_users, db_session):
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    created = await _create_user(client, headers, "CLR-MAIL-1")
    resp = await client.patch(f"/api/v1/users/{created['id']}", headers=headers, json={"email": None})
    assert resp.status_code == 200, resp.text
    assert resp.json()["email"] is None
    resp = await client.patch(
        f"/api/v1/users/{created['id']}", headers=headers, json={"email": "new@mep-hospital-test.dev"}
    )
    assert resp.json()["email"] == "new@mep-hospital-test.dev"
    bad = await client.patch(f"/api/v1/users/{created['id']}", headers=headers, json={"email": "nope"})
    assert bad.status_code in (400, 422)


async def test_reset_password_for_user_without_email(client, seeded_users):
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    created = (await _post_user(client, headers, "NOMAIL-5")).json()
    resp = await client.post(f"/api/v1/users/{created['id']}/reset-password", headers=headers)
    assert resp.status_code == 200, resp.text
