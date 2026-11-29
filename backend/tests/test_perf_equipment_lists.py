"""Query-count regression for the equipment list/search and the Standby
summary endpoints.  SYNTHETIC rows only.  The count must not grow with rows."""
from contextlib import contextmanager
from datetime import datetime, timezone

import pytest
from sqlalchemy import event

from app.models.equipment import Equipment, EquipmentStatus
from tests.conftest import auth_headers
from tests.test_pr34_standby import D, _tx, _world, at

pytestmark = pytest.mark.asyncio


@contextmanager
def count_queries(engine):
    stmts: list[str] = []

    def before(conn, cursor, statement, params, context, executemany):
        stmts.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", before)
    try:
        yield stmts
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", before)


async def _seed(db, w, start: int, n: int):
    issued = EquipmentStatus.ISSUED_TO_WARD
    for i in range(start, start + n):
        e = Equipment(
            equipment_name=f"Synthetic {i}",
            bcm_code=f"BCM-PERF-{i:05d}",
            asset_number=f"APERF-{i}",
            category_id=w.infusion.id,
            status=issued if i % 2 else EquipmentStatus.AVAILABLE_AT_POOL,
            created_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
        )
        db.add(e)
        await db.flush()
        if i % 2:
            await _tx(db, w, e, w.w5a if i % 4 == 1 else w.w5b, at(27, 21))
    await db.commit()


async def _get(client, db_engine, url, params, headers):
    with count_queries(db_engine) as stmts:
        r = await client.get(url, params=params, headers=headers)
    assert r.status_code == 200, r.text
    return len(stmts), r.json()


async def test_equipment_list_and_standby_query_count_is_constant(client, db_engine, db_session, seeded_users):
    headers = await auth_headers(client)
    w = await _world(db_session)
    await _seed(db_session, w, 0, 20)
    params = {"limit": 200, "q": "synthetic"}
    sb = {"date": D.isoformat()}
    small_list, _ = await _get(client, db_engine, "/api/v1/equipment", params, headers)
    small_sb, _ = await _get(client, db_engine, "/api/v1/standby-summary", sb, headers)
    await _seed(db_session, w, 20, 400)
    big_list, body = await _get(client, db_engine, "/api/v1/equipment", params, headers)
    big_sb, _ = await _get(client, db_engine, "/api/v1/standby-summary", sb, headers)
    assert len(body["items"]) == 200
    assert big_list == small_list
    assert big_sb == small_sb
    assert big_list <= 4
    assert big_sb <= 14
    print("QUERIES list", big_list, "standby", big_sb)
