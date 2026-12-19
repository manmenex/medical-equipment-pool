"""Monitor business-date range cap (92 days) and the light `count_only` mode."""
import pytest

from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF
from tests.conftest import auth_headers as _auth_headers
from tests.conftest import create_ward as _create_ward
from tests.test_pr32_monitor_api import _dispatch, _eq

pytestmark = pytest.mark.asyncio

URL = "/api/v1/monitor/events"


def _rng(f, t):
    return {"business_date_from": f, "business_date_to": t}


async def test_range_validation_and_count_only(client, seeded_users, db_session):
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    w = await _create_ward(client, admin, "W-RG", "Ward RG")
    for n in range(2):
        e = await _eq(client, admin, f"AST-RG-{n}", f"BCM-RG-{n}")
        await _dispatch(client, staff, e["id"], w)

    # 92 days inclusive is the maximum; 93 is refused with a clear 400.
    assert (await client.get(URL, headers=staff, params=_rng("2026-01-01", "2026-04-02"))).status_code == 200
    too_long = await client.get(URL, headers=staff, params=_rng("2026-01-01", "2026-04-03"))
    assert too_long.status_code == 400
    assert "92" in too_long.text
    assert (await client.get(URL, headers=staff, params=_rng("2026-02-02", "2026-02-01"))).status_code == 400
    # A single open-ended side is not a range and stays allowed.
    assert (await client.get(URL, headers=staff, params={"business_date_from": "2020-01-01"})).status_code == 200

    # count_only: total only, no rows.
    co = (await client.get(URL, headers=staff, params={"count_only": "true", "limit": 1})).json()
    assert co["items"] == [] and co["next_cursor"] is None and co["total"] == 2
