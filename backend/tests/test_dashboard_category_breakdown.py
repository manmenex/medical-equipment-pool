"""Dashboard category drill-down: breakdown must equal the summary card counts."""
from datetime import datetime, timezone
from uuid import UUID

import pytest
from sqlalchemy import update

from app.models.equipment import Equipment, EquipmentStatus
from app.models.user import ROLE_ADMINISTRATOR, ROLE_READ_ONLY
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio

URL = "/api/v1/dashboard/category-breakdown"
STATUSES = ["available_at_pool", "issued_to_ward", "unavailable_defective", "decommissioned"]


async def _mk_category(client, admin, name):
    r = await client.post("/api/v1/categories", headers=admin, json={"name": name})
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def _mk_equipment(client, admin, n, category_id):
    r = await client.post(
        "/api/v1/equipment",
        headers=admin,
        json={
            "asset_number": f"AST-BD-{n}",
            "equipment_name": f"Test Device {n}",
            "bcm_code": f"BCMBD{n}",
            "category_id": category_id,
        },
    )
    assert r.status_code == 201, r.text
    return r.json()["id"]


@pytest.fixture
async def ctx(client, seeded_users, db_session):
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)
    ro = await _auth_headers(client, ROLE_READ_ONLY)
    cat_a = await _mk_category(client, admin, "Cat A")
    cat_b = await _mk_category(client, admin, "Cat B")
    cats = [cat_a, cat_a, cat_a, cat_b, cat_b, cat_b, cat_b]
    states = [
        EquipmentStatus.AVAILABLE_AT_POOL,
        EquipmentStatus.AVAILABLE_AT_POOL,
        EquipmentStatus.ISSUED_TO_WARD,
        EquipmentStatus.UNAVAILABLE_DEFECTIVE,
        EquipmentStatus.DECOMMISSIONED,
        EquipmentStatus.AVAILABLE_AT_POOL,
        EquipmentStatus.AVAILABLE_AT_POOL,
    ]
    ids = [UUID(await _mk_equipment(client, admin, n, cat)) for n, cat in enumerate(cats)]
    for eid, st in zip(ids, states):
        await db_session.execute(update(Equipment).where(Equipment.id == eid).values(status=st))
    # ids[0]: demo device; ids[5]: returned to its owner (must never count).
    await db_session.execute(update(Equipment).where(Equipment.id == ids[0]).values(equipment_source="demo"))
    await db_session.execute(
        update(Equipment).where(Equipment.id == ids[5]).values(returned_to_owner_at=datetime.now(timezone.utc))
    )
    await db_session.commit()
    return {"admin": admin, "ro": ro, "cat_a": cat_a, "cat_b": cat_b}


async def test_requires_authentication(client, ctx):
    assert (await client.get(URL)).status_code == 401


async def test_any_authenticated_user_gets_grouped_sorted_counts(client, ctx):
    resp = await client.get(URL, headers=ctx["ro"])
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["total"] == 6  # 7 devices, 1 returned to owner excluded
    assert [(i["category_id"], i["count"]) for i in body["items"]] == [(ctx["cat_a"], 3), (ctx["cat_b"], 3)]

    avail = (await client.get(URL, headers=ctx["ro"], params={"status": "available_at_pool"})).json()
    # A: ids 0,1 available; B: id 6 available (id 5 returned to owner is excluded)
    assert [(i["category_id"], i["count"]) for i in avail["items"]] == [(ctx["cat_a"], 2), (ctx["cat_b"], 1)]
    assert avail["total"] == 3
    assert all(avail["items"][k]["count"] >= avail["items"][k + 1]["count"] for k in range(len(avail["items"]) - 1))


async def test_source_filter_and_validation(client, ctx):
    demo = (await client.get(URL, headers=ctx["ro"], params={"source": "demo"})).json()
    assert demo["total"] == 1
    assert demo["items"][0]["category_id"] == ctx["cat_a"]
    assert (await client.get(URL, headers=ctx["ro"], params={"source": "x"})).status_code == 422
    assert (await client.get(URL, headers=ctx["ro"], params={"status": "cleaning"})).status_code in (400, 422)


@pytest.mark.parametrize("source", ["all", "pool", "demo", "loan"])
async def test_sum_equals_summary_card_for_each_status(client, ctx, source):
    params = {} if source == "all" else {"source": source}
    summary = (await client.get("/api/v1/dashboard/summary", headers=ctx["ro"], params=params)).json()
    grand = (await client.get(URL, headers=ctx["ro"], params={**params, "status": "all"})).json()
    assert grand["total"] == sum(i["count"] for i in grand["items"]) == summary["total"]
    for status in STATUSES:
        body = (await client.get(URL, headers=ctx["ro"], params={**params, "status": status})).json()
        assert body["total"] == sum(i["count"] for i in body["items"]) == summary[status], (source, status)
