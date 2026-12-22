"""Smart ward suggestions (Owner 2026-12-14): transitions, shift/user separation,
neighbour fill, voided/deleted excluded, empty history. SQLite."""
from datetime import datetime, timedelta, timezone

import pytest

from app.models.equipment import Equipment, EquipmentStatus
from app.models.master_data import Ward
from app.models.transaction import BorrowTransaction, TransactionStatus
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY
from app.services.ward_suggestion_service import suggest_wards
from tests.conftest import auth_headers as _auth_headers

pytestmark = pytest.mark.asyncio
URL = "/api/v1/wards/suggestions"
# Wed 2026-12-09 14:00 Bangkok = 07:00Z -> Day shift of 2026-12-09.
NOW = datetime(2026, 12, 9, 10, 0, tzinfo=timezone.utc)  # 17:00 Bangkok, Day
_n = 0


def at(day_offset=0, hour=9, minute=0):
    """Bangkok wall-clock hour on NOW's date (+offset days) as UTC."""
    base = datetime(2026, 12, 9, hour, minute, tzinfo=timezone(timedelta(hours=7)))
    return (base + timedelta(days=day_offset)).astimezone(timezone.utc)


async def wards(db, *names):
    out = {}
    for i, n in enumerate(names):
        w = Ward(code=f"W{i}", name=n)
        db.add(w)
        out[n] = w
    await db.flush()
    return out


async def ev(db, user, ward, ts, *, kind="dispatch", status=TransactionStatus.CLOSED, deleted=False, receipt_ward=None):
    global _n
    _n += 1
    e = Equipment(equipment_name=f"D{_n}", bcm_code=f"BCM-WS-{_n}", asset_number=f"AWS-{_n}",
                  status=EquipmentStatus.AVAILABLE_AT_POOL,
                  deleted_at=datetime(2026, 12, 1, tzinfo=timezone.utc) if deleted else None)
    db.add(e)
    await db.flush()
    kw = dict(transaction_no=f"TWS-{_n}", equipment_id=e.id, status=status, borrowed_at=ts)
    if kind == "dispatch":
        kw.update(ward_id=ward.id, borrower_user_id=user.id)
    else:
        kw.update(ward_id=ward.id, receipt_ward_id=receipt_ward.id if receipt_ward else None,
                  returned_at=ts, received_by_user_id=user.id, borrowed_at=ts - timedelta(hours=1))
    db.add(BorrowTransaction(**kw))
    await db.flush()


async def run(db, user, kind="dispatch"):
    return await suggest_wards(db, user_id=user.id, kind=kind, now=NOW)


def names(res):
    return [(r["name"], r["reason"]) for r in res]


async def test_empty_history(db_session, seeded_users):
    assert await run(db_session, seeded_users[ROLE_EQUIPMENT_POOL_STAFF]) == []


async def test_next_ranked_by_transition_count(db_session, seeded_users):
    u = seeded_users[ROLE_EQUIPMENT_POOL_STAFF]
    w = await wards(db_session, "Ward 6B", "Ward 8A", "Ward 7A", "Ward 5C")
    # Past days (Day shift): 6B -> 8A twice, 6B -> 7A once, 6B -> 5C once, 8A -> 5C once.
    for d, seq in ((-1, ["Ward 6B", "Ward 8A"]), (-2, ["Ward 6B", "Ward 8A"]),
                   (-3, ["Ward 6B", "Ward 7A"]), (-4, ["Ward 6B", "Ward 5C"]), (-5, ["Ward 8A", "Ward 5C"])):
        for i, name in enumerate(seq):
            await ev(db_session, u, w[name], at(d, 9 + i))
    await ev(db_session, u, w["Ward 6B"], at(0, 9))  # latest in the current shift
    res = await run(db_session, u)
    assert names(res)[0] == ("Ward 8A", "next")
    assert {n for n, r in names(res) if r == "next"} == {"Ward 8A", "Ward 7A", "Ward 5C"}
    assert res[0]["ward_id"] == str(w["Ward 8A"].id)


async def test_job_counts_once_not_per_device(db_session, seeded_users):
    u = seeded_users[ROLE_EQUIPMENT_POOL_STAFF]
    w = await wards(db_session, "Ward A", "Ward B", "Ward C")
    # Day -1: A -> (B x3 devices); Day -2: A -> C once. B must not outrank... equal only if counted per job.
    await ev(db_session, u, w["Ward A"], at(-1, 9))
    for m in (10, 11, 12):
        await ev(db_session, u, w["Ward B"], at(-1, 10, m))
    await ev(db_session, u, w["Ward A"], at(-2, 9))
    await ev(db_session, u, w["Ward C"], at(-2, 10))
    await ev(db_session, u, w["Ward A"], at(-3, 9))
    await ev(db_session, u, w["Ward C"], at(-3, 10))
    await ev(db_session, u, w["Ward A"], at(0, 9))
    res = names(await run(db_session, u))
    assert res[0] == ("Ward C", "next") and ("Ward B", "next") in res


async def test_shift_separation(db_session, seeded_users):
    u = seeded_users[ROLE_EQUIPMENT_POOL_STAFF]
    w = await wards(db_session, "Ward 1", "Ward 2")
    # Night-shift habit 1 -> 2 (22:00 and 23:00 Bangkok); none in Day.
    for d in (-1, -2):
        await ev(db_session, u, w["Ward 1"], at(d, 22))
        await ev(db_session, u, w["Ward 2"], at(d, 23))
    await ev(db_session, u, w["Ward 1"], at(0, 9))  # current Day shift
    res = names(await run(db_session, u))
    assert ("Ward 2", "next") not in res  # night stats ignored in the day shift


async def test_per_user_separation(db_session, seeded_users):
    me, other = seeded_users[ROLE_EQUIPMENT_POOL_STAFF], seeded_users[ROLE_ADMINISTRATOR]
    w = await wards(db_session, "Ward X", "Ward Y")
    for d in (-1, -2):
        await ev(db_session, other, w["Ward X"], at(d, 9))
        await ev(db_session, other, w["Ward Y"], at(d, 10))
    await ev(db_session, me, w["Ward X"], at(0, 9))
    assert ("Ward Y", "next") not in names(await run(db_session, me))
    assert await run(db_session, seeded_users[ROLE_READ_ONLY]) == []


async def test_neighbour_fill_prefers_same_suffix(db_session, seeded_users):
    u = seeded_users[ROLE_EQUIPMENT_POOL_STAFF]
    w = await wards(db_session, "Ward 8A", "Ward 9A", "Ward 7A", "Ward 8B", "Ward 12A", "ICU 9A")
    await ev(db_session, u, w["Ward 8A"], at(0, 9))
    res = names(await run(db_session, u))
    assert res[:2] == [("Ward 9A", "neighbour"), ("Ward 7A", "neighbour")]
    assert ("Ward 8B", "neighbour") in res and all(n not in ("ICU 9A", "Ward 12A", "Ward 8A") for n, _ in res)
    assert len(res) <= 4


async def test_stats_come_before_neighbours(db_session, seeded_users):
    u = seeded_users[ROLE_EQUIPMENT_POOL_STAFF]
    w = await wards(db_session, "Ward 8A", "Ward 9A", "Ward 7A", "Ward 3C")
    for d in (-1, -2):
        await ev(db_session, u, w["Ward 8A"], at(d, 9))
        await ev(db_session, u, w["Ward 3C"], at(d, 10))
    await ev(db_session, u, w["Ward 8A"], at(0, 9))
    assert names(await run(db_session, u))[:3] == [("Ward 3C", "next"), ("Ward 9A", "neighbour"), ("Ward 7A", "neighbour")]


async def test_frequent_when_no_recent_ward(db_session, seeded_users):
    u = seeded_users[ROLE_EQUIPMENT_POOL_STAFF]
    w = await wards(db_session, "Ward P", "Ward Q")
    for d in (-1, -2, -3):
        await ev(db_session, u, w["Ward P"], at(d, 9))
    await ev(db_session, u, w["Ward Q"], at(-4, 9))
    assert names(await run(db_session, u)) == [("Ward P", "frequent"), ("Ward Q", "frequent")]


async def test_voided_deleted_and_old_excluded(db_session, seeded_users):
    u = seeded_users[ROLE_EQUIPMENT_POOL_STAFF]
    w = await wards(db_session, "Ward A", "Ward B", "Ward C", "Ward D")
    await ev(db_session, u, w["Ward A"], at(-1, 9))
    await ev(db_session, u, w["Ward B"], at(-1, 10), status=TransactionStatus.VOIDED)
    await ev(db_session, u, w["Ward A"], at(-2, 9))
    await ev(db_session, u, w["Ward C"], at(-2, 10), deleted=True)
    await ev(db_session, u, w["Ward A"], at(-40, 9))  # outside the 30-day window
    await ev(db_session, u, w["Ward D"], at(-40, 10))
    await ev(db_session, u, w["Ward A"], at(0, 9))
    res = names(await run(db_session, u))
    assert all(n not in ("Ward B", "Ward C", "Ward D") or r != "next" for n, r in res)


async def test_receipt_kind_uses_receipt_ward(db_session, seeded_users):
    u = seeded_users[ROLE_EQUIPMENT_POOL_STAFF]
    w = await wards(db_session, "Ward A", "Ward B", "Ward Z")
    for d in (-1, -2):
        await ev(db_session, u, w["Ward Z"], at(d, 9), kind="receipt", receipt_ward=w["Ward A"])
        await ev(db_session, u, w["Ward Z"], at(d, 10), kind="receipt", receipt_ward=w["Ward B"])
    await ev(db_session, u, w["Ward Z"], at(0, 9), kind="receipt", receipt_ward=w["Ward A"])
    assert names(await run(db_session, u, "receipt"))[0] == ("Ward B", "next")
    assert await run(db_session, u, "dispatch") == []


async def test_endpoint_roles_and_shape(client, seeded_users):
    ok = await client.get(URL, params={"kind": "dispatch"}, headers=await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF))
    assert ok.status_code == 200 and ok.json() == []
    assert (await client.get(URL, params={"kind": "receipt"}, headers=await _auth_headers(client, ROLE_ADMINISTRATOR))).status_code == 200
    assert (await client.get(URL, params={"kind": "dispatch"}, headers=await _auth_headers(client, ROLE_READ_ONLY))).status_code == 403
    assert (await client.get(URL, params={"kind": "x"}, headers=await _auth_headers(client, ROLE_ADMINISTRATOR))).status_code == 422


async def test_shift_boundaries_0800_2000(db_session, seeded_users):
    u = seeded_users[ROLE_EQUIPMENT_POOL_STAFF]
    w = await wards(db_session, "Ward 1", "Ward 2")
    # 07:59 is still the Night of D-1, 08:00 starts the Day of D; 19:59 Day, 20:00 Night.
    await ev(db_session, u, w["Ward 1"], at(0, 7, 59))
    now_day = at(0, 8, 0)
    assert await suggest_wards(db_session, user_id=u.id, kind="dispatch", now=now_day) == []  # no Day event yet
    await ev(db_session, u, w["Ward 2"], at(0, 19, 59))
    assert names(await suggest_wards(db_session, user_id=u.id, kind="dispatch", now=at(0, 19, 59, ))) [0][0] in ("Ward 1", "Ward 2")
    # At 20:00 the shift is Night: the Day event of 19:59 is not its "most recent ward"
    # and not in its stats; only the 07:59 Night event is (as "frequent").
    night = await suggest_wards(db_session, user_id=u.id, kind="dispatch", now=at(0, 20, 0))
    assert names(night) == [("Ward 1", "frequent")]


async def test_frequent_fills_when_latest_ward_has_no_number(db_session, seeded_users):
    """Owner 2026-12-21: chips vanished after a non-numbered ward (no transitions yet)."""
    u = seeded_users[ROLE_EQUIPMENT_POOL_STAFF]
    w = await wards(db_session, "Wellness Center", "Ward 6B", "Ward 8A")
    for d in (-1, -2):
        await ev(db_session, u, w["Ward 6B"], at(d, 9))
        await ev(db_session, u, w["Ward 8A"], at(d, 11))
    await ev(db_session, u, w["Wellness Center"], at(0, 9))
    got = names(await run(db_session, u))
    assert {n for n, r in got if r == "frequent"} == {"Ward 6B", "Ward 8A"}
    assert "Wellness Center" not in {n for n, _ in got}
