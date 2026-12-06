import pytest
from sqlalchemy import select

from app.models.audit import AuditLog
from app.models.user import ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY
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


LINE_URL = "/api/v1/settings/standby-line-wards"


def _body(ids, cutoff="night"):
    return {"cutoff": cutoff, "excluded_ward_ids": ids}


async def test_line_wards_defaults_auth_and_roundtrip(client, seeded_users, db_session):
    assert (await client.get(LINE_URL, params={"cutoff": "night"})).status_code in (401, 403)
    staff = await auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    r = await client.get(LINE_URL, headers=staff, params={"cutoff": "night"})
    assert r.json() == {"cutoff": "night", "excluded_ward_ids": []}
    ro = await auth_headers(client, ROLE_READ_ONLY)
    assert (await client.put(LINE_URL, headers=ro, json=_body(["ward:W5A"]))).status_code == 403
    # Pool staff may write this key (audited); other settings keys stay admin-only.
    assert (await client.put(LINE_URL, headers=staff, json=_body(["ward:W5C"]))).status_code == 200
    assert (await client.put(URL, headers=staff, json={"correction_reasons": ["x"]})).status_code == 403
    assert len(await _logs(db_session)) == 1
    await db_session.rollback()
    assert (await client.put(LINE_URL, json=_body([]))).status_code in (401, 403)
    admin = await auth_headers(client)
    r = await client.put(LINE_URL, headers=admin, json=_body(["ward:W5A", "ward:W5B"]))
    assert r.status_code == 200, r.text
    got = await client.get(LINE_URL, headers=staff, params={"cutoff": "night"})
    assert got.json() == {"cutoff": "night", "excluded_ward_ids": ["ward:W5A", "ward:W5B"]}
    logs = await _logs(db_session)
    assert len(logs) == 2 and logs[-1].action == "update"
    assert any(
        l.after_data == {"standby_line_excluded_ward_ids": ["ward:W5A", "ward:W5B"], "cutoff": "night"} for l in logs
    )


async def test_line_wards_night_and_day_are_independent(client, seeded_users):
    """D40: each cut-off keeps its own selection; writing one never changes the other."""
    staff = await auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    assert (await client.put(LINE_URL, headers=staff, json=_body(["ward:W5A"], "night"))).status_code == 200
    day = await client.get(LINE_URL, headers=staff, params={"cutoff": "day"})
    assert day.json() == {"cutoff": "day", "excluded_ward_ids": []}
    assert (await client.put(LINE_URL, headers=staff, json=_body(["ward:W6A", "ward:W7A"], "day"))).status_code == 200
    night = await client.get(LINE_URL, headers=staff, params={"cutoff": "night"})
    assert night.json()["excluded_ward_ids"] == ["ward:W5A"]
    day = await client.get(LINE_URL, headers=staff, params={"cutoff": "day"})
    assert day.json()["excluded_ward_ids"] == ["ward:W6A", "ward:W7A"]
    # Clearing Day leaves Night as it was.
    assert (await client.put(LINE_URL, headers=staff, json=_body([], "day"))).status_code == 200
    night = await client.get(LINE_URL, headers=staff, params={"cutoff": "night"})
    assert night.json()["excluded_ward_ids"] == ["ward:W5A"]


@pytest.mark.parametrize("params", [{}, {"cutoff": "noon"}])
async def test_line_wards_get_requires_valid_cutoff(client, seeded_users, params):
    staff = await auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    assert (await client.get(LINE_URL, headers=staff, params=params)).status_code == 422


@pytest.mark.parametrize(
    "body",
    [
        {"excluded_ward_ids": ["ward:W5A"]},
        {"cutoff": "noon", "excluded_ward_ids": []},
        {"cutoff": "night", "excluded_ward_ids": ["W5A"]},
        {"cutoff": "night", "excluded_ward_ids": ["ward:"]},
        {"cutoff": "night", "excluded_ward_ids": ["ward:a", "ward:a"]},
        {"cutoff": "night", "excluded_ward_ids": [f"ward:{i}" for i in range(201)]},
        {"cutoff": "night", "excluded_ward_ids": ["ward:" + "x" * 120]},
        {"cutoff": "night", "excluded_ward_ids": "ward:a"},
        {"other": 1},
    ],
)
async def test_line_wards_validation(client, seeded_users, db_session, body):
    admin = await auth_headers(client)
    assert (await client.put(LINE_URL, headers=admin, json=body)).status_code in (400, 422)
    assert await _logs(db_session) == []


async def test_line_wards_boundary_200_allowed(client, seeded_users):
    admin = await auth_headers(client)
    ids = [f"ward:{i}" for i in range(200)]
    assert (await client.put(LINE_URL, headers=admin, json=_body(ids))).status_code == 200


async def test_render_text_hides_excluded_rows_even_when_positive():
    from datetime import date, datetime, timezone

    from app.services import standby_summary_service as svc

    def f(key, label, v):
        return svc.FieldValue(key=key, label=label, system_value=v)

    z = f("x", "x", 0)
    s = svc.StandbySummary(
        summary_date=date(2026, 7, 28), cutoff="night", cutoff_at=datetime.now(timezone.utc),
        business_day_start=datetime.now(timezone.utc), infusion_categories=[], pneumatic_categories=[],
        wards=[f("ward:Ward 5", "Ward 5", 3), f("ward:W5B", "W5B", 2)], bme_devices=z, chargers=z, clamps=z, ready=z,
        baseline=svc.Baseline(None, None, None), pneumatic_in_use=z, pneumatic_returned=z,
    )
    assert "W5 = 3 เครื่อง" in svc.render_text(s)
    out = svc.render_text(s, {"ward:Ward 5"})
    assert "W5 =" not in out and "W5 B = 2 เครื่อง" in out
