import uuid

import pytest
from sqlalchemy import select

from app.models.audit import AuditLog
from app.models.user import ROLE_ADMINISTRATOR, ROLE_READ_ONLY
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio


async def _create_user(client, headers, employee_code: str) -> dict:
    resp = await client.post(
        "/api/v1/users",
        headers=headers,
        json={
            "employee_code": employee_code,
            "full_name": "Original Name",
            "password": "Password@123",
            "role_name": ROLE_READ_ONLY,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_admin_can_rename_user_with_audit_row_and_no_password(client, seeded_users, db_session):
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    created = await _create_user(client, headers, "REN-USR-0001")
    resp = await client.patch(
        f"/api/v1/users/{created['id']}", headers=headers, json={"full_name": "  Somchai Jaidee  "}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["full_name"] == "Somchai Jaidee"
    assert resp.json()["employee_code"] == "REN-USR-0001"
    rows = (
        (
            await db_session.execute(
                select(AuditLog).where(
                    AuditLog.action == "update",
                    AuditLog.entity_type == "user",
                    AuditLog.entity_id == uuid.UUID(created["id"]),
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1
    assert rows[0].before_data["full_name"] == "Original Name"
    assert rows[0].after_data["full_name"] == "Somchai Jaidee"
    assert "password" not in rows[0].after_data


async def test_non_admin_cannot_rename_user(client, seeded_users):
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)
    created = await _create_user(client, admin, "REN-USR-0002")
    other = await _auth_headers(client, ROLE_READ_ONLY)
    resp = await client.patch(f"/api/v1/users/{created['id']}", headers=other, json={"full_name": "Hacker"})
    assert resp.status_code == 403


@pytest.mark.parametrize("name", ["", "   ", "x" * 101])
async def test_rename_rejects_blank_or_too_long(client, seeded_users, name):
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    created = await _create_user(client, headers, "REN-USR-0003")
    resp = await client.patch(f"/api/v1/users/{created['id']}", headers=headers, json={"full_name": name})
    assert resp.status_code == 422
