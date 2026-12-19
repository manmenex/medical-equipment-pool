"""Query-count regression for GET /monitor/events.  SYNTHETIC rows only.
The number of SQL statements must not grow with the number of rows."""
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import event

from app.models.equipment import Equipment, EquipmentStatus
from app.models.transaction import BorrowTransaction, TransactionStatus
from tests.conftest import auth_headers
from tests.test_pr34_standby import _world

pytestmark = pytest.mark.asyncio

NOW = datetime(2026, 12, 1, 3, 0, tzinfo=timezone.utc)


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
    """n closed transactions spread back in time, one per equipment."""
    eqs = [
        Equipment(
            equipment_name=f"Synthetic {i}",
            bcm_code=f"BCM-MON-{i:05d}",
            asset_number=f"AMON-{i}",
            category_id=w.infusion.id,
            status=EquipmentStatus.AVAILABLE_AT_POOL,
            created_at=NOW,
        )
        for i in range(start, start + n)
    ]
    db.add_all(eqs)
    await db.flush()
    txs = []
    for k, e in enumerate(eqs):
        i = start + k
        borrowed = NOW - timedelta(minutes=17 * i)
        txs.append(
            BorrowTransaction(
                transaction_no=f"TMON-{i}",
                equipment_id=e.id,
                ward_id=(w.w5a if i % 2 else w.w5b).id,
                borrowed_at=borrowed,
                returned_at=borrowed + timedelta(hours=3),
                status=TransactionStatus.CLOSED,
            )
        )
    db.add_all(txs)
    await db.commit()


async def _get(client, engine, params, headers):
    with count_queries(engine) as stmts:
        t0 = time.perf_counter()
        r = await client.get("/api/v1/monitor/events", params=params, headers=headers)
        ms = (time.perf_counter() - t0) * 1000
    assert r.status_code == 200, r.text
    return len(stmts), ms, r.json()


PARAMS = {"limit": 100, "include_voided": "true", "business_date_from": "2026-10-01", "business_date_to": "2026-12-02"}


async def test_monitor_query_count_is_constant(client, db_engine, db_session, seeded_users):
    headers = await auth_headers(client)
    w = await _world(db_session)
    await _seed(db_session, w, 0, 30)
    small = {k: (await _get(client, db_engine, {**PARAMS, "kind": k}, headers))[0] for k in ("dispatch", "receipt")}
    await _seed(db_session, w, 30, 5000)
    for kind in ("dispatch", "receipt"):
        q_big, ms, body = await _get(client, db_engine, {**PARAMS, "kind": kind}, headers)
        assert len(body["items"]) == 100
        assert q_big == small[kind], (kind, small[kind], q_big)
        print("MONITOR", kind, "queries", q_big, "ms", round(ms), "total", body["total"])
        assert q_big <= 6  # auth (2) + count + rows + cuffs + correction links
        q2, ms2, p2 = await _get(client, db_engine, {**PARAMS, "kind": kind, "cursor": body["next_cursor"]}, headers)
        assert p2["total"] is None and len(p2["items"]) == 100 and q2 == q_big - 1  # no count on "load more"
        q3, ms3, p3 = await _get(client, db_engine, {**PARAMS, "kind": kind, "count_only": "true"}, headers)
        assert p3["items"] == [] and p3["total"] == body["total"] and q3 == 3  # auth (2) + count
        print("MONITOR", kind, "page2 queries", q2, "ms", round(ms2), "count_only queries", q3, "ms", round(ms3))
