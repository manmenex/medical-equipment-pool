import pytest
from sqlalchemy import select

from app.models.audit import AuditLog
from app.models.user import ROLE_EQUIPMENT_POOL_STAFF
from tests.conftest import auth_headers, create_ward

pytestmark = pytest.mark.asyncio
URL = "/api/v1/settings/quick-presets"
DEFAULTS = ["เสีย", "มีปัญหา", "ผิดเครื่อง", "คีย์ผิด"]


async def _logs(db_session):
    return (await db_session.execute(select(AuditLog).where(AuditLog.entity_type == "app_settings"))).scalars().all()


async def test_defaults_and_auth(client, seeded_users):
    assert (await client.get(URL)).status_code in (401, 403)
    staff = await auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    r = await client.get(URL, headers=staff)
    assert r.status_code == 200
    assert r.json() == {"ward_ids": [], "correction_reasons": DEFAULTS}


async def test_put_requires_admin(client, seeded_users):
    staff = await auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    r = await client.put(URL, headers=staff, json={"correction_reasons": ["x"]})
    assert r.status_code == 403
    assert (await client.put(URL, json={})).status_code in (401, 403)


async def test_put_roundtrip_ordering_and_audit(client, seeded_users, db_session):
    admin = await auth_headers(client)
    w1 = await create_ward(client, admin, "W1")
    w2 = await create_ward(client, admin, "W2")
    r = await client.put(URL, headers=admin, json={"ward_ids": [w2, w1], "correction_reasons": ["  ก  ", "ข"]})
    assert r.status_code == 200, r.text
    assert r.json() == {"ward_ids": [w2, w1], "correction_reasons": ["ก", "ข"]}
    staff = await auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    assert (await client.get(URL, headers=staff)).json() == r.json()
    # Partial update leaves the other section alone; an empty list is honoured (no default fallback).
    r2 = await client.put(URL, headers=admin, json={"correction_reasons": []})
    assert r2.json() == {"ward_ids": [w2, w1], "correction_reasons": []}
    logs = await _logs(db_session)
    assert len(logs) == 2
    assert all(entry.action == "update" for entry in logs)


@pytest.mark.parametrize(
    "body",
    [
        {"correction_reasons": ["   "]},
        {"correction_reasons": [""]},
        {"correction_reasons": ["a", "A"]},
        {"correction_reasons": [f"r{i}" for i in range(31)]},
        {"correction_reasons": ["x" * 41]},
        {"ward_ids": ["not-a-uuid"]},
        {"unknown": 1},
    ],
)
async def test_validation_rejected(client, seeded_users, body):
    admin = await auth_headers(client)
    assert (await client.put(URL, headers=admin, json=body)).status_code in (400, 422)


async def test_unknown_ward_and_duplicates_rejected(client, seeded_users, db_session):
    admin = await auth_headers(client)
    r = await client.put(URL, headers=admin, json={"ward_ids": ["00000000-0000-0000-0000-000000000001"]})
    assert r.status_code == 400
    w1 = await create_ward(client, admin, "W1")
    assert (await client.put(URL, headers=admin, json={"ward_ids": [w1, w1]})).status_code in (400, 422)
    assert await _logs(db_session) == []
