import pytest

from app.models.user import ROLE_ADMINISTRATOR
from tests.conftest import auth_headers as _auth_headers
from tests.conftest import on_demand_borrow_payload as _payload

pytestmark = pytest.mark.asyncio


async def test_history_includes_ward_name_only_for_issued_rows(client, seeded_users):
    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    created = await client.post(
        "/api/v1/equipment", headers=headers, json={"asset_number": "AST-HW-1", "equipment_name": "Test Pump"}
    )
    assert created.status_code == 201, created.text
    eq_id = created.json()["id"]
    payload = await _payload(client, headers, eq_id, ward_code="W-HW-1")
    borrow = await client.post("/api/v1/borrow", headers=headers, json=payload)
    assert borrow.status_code == 201, borrow.text
    ret = await client.post(
        f"/api/v1/return/{borrow.json()['id']}", headers=headers, json={"receipt_outcome": "usable"}
    )
    assert ret.status_code == 200, ret.text

    rows = (await client.get(f"/api/v1/equipment/{eq_id}/history", headers=headers)).json()
    issued = [r for r in rows if r["to_status"] == "issued_to_ward"]
    others = [r for r in rows if r["to_status"] != "issued_to_ward"]
    assert len(issued) == 1 and issued[0]["ward_name"]
    assert others and all(r["ward_name"] is None for r in others)
