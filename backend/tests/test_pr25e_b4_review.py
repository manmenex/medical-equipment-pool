"""Roadmap PR25E slice B4: conflict review list/detail, dismiss, apply-now
(docs/design/PR25D_OFFLINE_OPERATION_PLAN.md sections 9.6, 9.8, 17 item 9)."""
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import func, select, update

from app.models.audit import AuditLog
from app.crud.client_operation import AUDIT_ACTION_SYNC_CONFLICT_RESOLVED
from app.services.sync_review_service import OP_TOO_OLD_CODE
from app.models.client_operation import ClientOperation
from app.models.equipment import Equipment, EquipmentStatus, EquipmentStatusHistory
from app.models.export import ExportEvent
from app.models.transaction import BorrowTransaction
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY
from tests.conftest import auth_headers as _auth_headers
from tests.test_pr25e_b2_sync_ops import _equipment, _send, _user, _ward, dispatch_op, receipt_op

pytestmark = pytest.mark.asyncio
C = "/api/v1/sync/conflicts"


@pytest.fixture
async def ctx(client, seeded_users):
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    ro = await _auth_headers(client, ROLE_READ_ONLY)
    return {
        "admin": admin, "staff": staff, "ro": ro,
        "staff_id": await _user(client, staff), "admin_id": await _user(client, admin),
        "ward": await _ward(client, admin), "eq": await _equipment(client, admin),
    }


async def _count(db, model, *where):
    q = select(func.count()).select_from(model)
    for w in where:
        q = q.where(w)
    return (await db.execute(q)).scalar_one()


async def _conflict(client, ctx, seq=2):
    """op1 dispatches the equipment; op2 conflicts. Returns (op1, op2)."""
    op1 = dispatch_op(ctx["staff_id"], ctx["eq"], ctx["ward"], seq=1)
    assert (await _send(client, ctx["staff"], op1))[0]["result"] == "applied"
    op2 = dispatch_op(ctx["staff_id"], ctx["eq"], ctx["ward"], seq=seq)
    assert (await _send(client, ctx["staff"], op2))[0]["code"] == "DISPATCH_STATUS_WARNING"
    return op1, op2


async def _free_equipment(client, ctx, op1):
    r = receipt_op(ctx["staff_id"], op1["op_id"], seq=9)
    assert (await _send(client, ctx["staff"], r))[0]["result"] == "applied"


async def test_list_detail_and_information_boundary(client, ctx):
    op1, op2 = await _conflict(client, ctx)
    r = await client.get(C, headers=ctx["staff"])
    assert r.status_code == 200
    body = r.json()
    assert body["total"] == 1 and body["items"][0]["op_id"] == op2["op_id"]
    it = body["items"][0]
    assert it["result_code"] == "DISPATCH_STATUS_WARNING" and it["operator"]["id"] == ctx["staff_id"]
    assert it["equipment"]["status"] == "issued_to_ward" and it["ward_name"] == "W-B2"
    assert "payload" not in it
    text = r.text + (await client.get(f"{C}/{op2['op_id']}", headers=ctx["staff"])).text
    for forbidden in ("AST-B2-1", "item_no", "asset_number", "email", "payload_hash"):
        assert forbidden not in text
    d = (await client.get(f"{C}/{op2['op_id']}", headers=ctx["admin"])).json()
    assert d["apply_now_possible"] is False and d["apply_now_blocker"] == "DISPATCH_STATUS_WARNING"
    assert d["payload_summary"]["dispatch_type"] == "on_demand"


async def test_filters_pagination_and_stale_first(client, ctx, db_session):
    eq2 = await _equipment(client, ctx["admin"], n=2)
    await _send(client, ctx["staff"], dispatch_op(ctx["staff_id"], ctx["eq"], ctx["ward"], seq=1))
    ops = [dispatch_op(ctx["staff_id"], ctx["eq"], ctx["ward"], seq=s) for s in (2, 3, 4)]
    for o in ops:
        await _send(client, ctx["staff"], o)
    # newest op is stale -> must sort first although received last
    await db_session.execute(
        update(ClientOperation).where(ClientOperation.op_id == uuid.UUID(ops[2]["op_id"])).values(stale_context=True)
    )
    await db_session.commit()
    items = (await client.get(C, headers=ctx["staff"])).json()["items"]
    assert [i["op_id"] for i in items][0] == ops[2]["op_id"] and items[0]["stale_context"]
    p1 = (await client.get(C, headers=ctx["staff"], params={"limit": 2})).json()
    p2 = (await client.get(C, headers=ctx["staff"], params={"limit": 2, "offset": 2})).json()
    assert p1["total"] == 3 and len(p1["items"]) == 2 and len(p2["items"]) == 1
    assert {i["op_id"] for i in p1["items"] + p2["items"]} == {o["op_id"] for o in ops}
    f = (await client.get(C, headers=ctx["staff"], params={"stale_context": "true"})).json()
    assert f["total"] == 1
    assert (await client.get(C, headers=ctx["staff"], params={"result_code": "NOPE"})).json()["total"] == 0
    assert (await client.get(C, headers=ctx["staff"], params={"op_type": "receipt"})).json()["total"] == 0
    assert (await client.get(C, headers=ctx["staff"], params={"status": "bogus"})).status_code == 400
    assert (await client.get(C, headers=ctx["staff"], params={"limit": 101})).status_code == 422
    # expired pending rows are listed, fresh ones are not
    fresh = receipt_op(ctx["staff_id"], str(uuid.uuid4()), seq=20)
    old = receipt_op(ctx["staff_id"], str(uuid.uuid4()), seq=21)
    await _send(client, ctx["staff"], fresh, old)
    await db_session.execute(
        update(ClientOperation).where(ClientOperation.op_id == uuid.UUID(old["op_id"]))
        .values(first_seen_at=datetime.now(timezone.utc) - timedelta(hours=49))
    )
    await db_session.commit()
    ids = {i["op_id"] for i in (await client.get(C, headers=ctx["staff"])).json()["items"]}
    assert old["op_id"] in ids and fresh["op_id"] not in ids
    assert (await client.get(f"{C}/{fresh['op_id']}", headers=ctx["staff"])).status_code == 404


async def test_rbac_and_admin_only_class(client, ctx, db_session):
    _, op2 = await _conflict(client, ctx)
    assert (await client.get(C, headers=ctx["ro"])).status_code == 403
    assert (await client.get(C)).status_code == 401
    oid = op2["op_id"]
    assert (await client.post(f"{C}/{oid}/dismiss", headers=ctx["ro"], json={"reason": "not_real"})).status_code == 403
    assert (await client.post(f"{C}/{oid}/apply-now", headers=ctx["ro"])).status_code == 403
    await db_session.execute(update(ClientOperation).where(ClientOperation.op_id == uuid.UUID(oid)).values(result_code="FORBIDDEN"))
    await db_session.commit()
    assert (await client.get(C, headers=ctx["staff"])).json()["total"] == 0
    assert (await client.get(C, headers=ctx["admin"])).json()["total"] == 1
    for call in (
        client.get(f"{C}/{oid}", headers=ctx["staff"]),
        client.post(f"{C}/{oid}/dismiss", headers=ctx["staff"], json={"reason": "not_real"}),
        client.post(f"{C}/{oid}/apply-now", headers=ctx["staff"]),
    ):
        r = await call
        assert r.status_code == 403 and r.json()["code"] == "SYNC_REVIEW_ADMIN_ONLY"
    r = await client.post(f"{C}/{oid}/dismiss", headers=ctx["admin"], json={"reason": "not_real"})
    assert r.status_code == 200


async def test_dismiss_requires_reason_and_audits(client, ctx, db_session):
    _, op2 = await _conflict(client, ctx)
    oid = op2["op_id"]
    url = f"{C}/{oid}/dismiss"
    assert (await client.post(url, headers=ctx["staff"], json={})).status_code == 422
    assert (await client.post(url, headers=ctx["staff"], json={"reason": "whatever"})).status_code == 422
    exports = await _count(db_session, ExportEvent)
    r = await client.post(url, headers=ctx["admin"], json={"reason": "already_recorded", "note": "same item"})
    assert r.status_code == 200 and r.json()["resolution"] == "dismissed"
    row = (await db_session.execute(select(ClientOperation).where(ClientOperation.op_id == uuid.UUID(oid)))).scalar_one()
    await db_session.refresh(row)
    assert row.status == "resolved" and str(row.resolved_by) == ctx["admin_id"] and row.resolution_note == "already_recorded: same item"
    log = (await db_session.execute(select(AuditLog).where(AuditLog.action == "sync_conflict_resolved"))).scalar_one()
    assert str(log.user_id) == ctx["admin_id"] and log.after_data["original_user_id"] == ctx["staff_id"]
    assert log.after_data["original_op_id"] == oid and log.before_data["status"] == "conflict"
    assert await _count(db_session, ExportEvent) == exports
    assert await _count(db_session, BorrowTransaction) == 1
    # not resolvable twice; resend of the original is a silent duplicate
    assert (await client.post(url, headers=ctx["staff"], json={"reason": "not_real"})).json()["code"] == "SYNC_OP_NOT_RESOLVABLE"
    assert (await client.post(f"{C}/{oid}/apply-now", headers=ctx["staff"])).status_code == 409
    assert (await _send(client, ctx["staff"], op2))[0]["result"] == "duplicate"
    assert (await client.get(C, headers=ctx["staff"])).json()["total"] == 0
    assert (await client.get(C, headers=ctx["staff"], params={"status": "resolved"})).json()["items"][0]["dismiss_reason"] == "already_recorded"


async def test_cannot_resolve_applied_or_unknown(client, ctx):
    op1, _ = await _conflict(client, ctx)
    for path in ("dismiss", "apply-now"):
        r = await client.post(f"{C}/{op1['op_id']}/{path}", headers=ctx["admin"], json={"reason": "not_real"} if path == "dismiss" else None)
        assert r.status_code == 409 and r.json()["code"] == "SYNC_OP_NOT_RESOLVABLE"
    assert (await client.get(f"{C}/{op1['op_id']}", headers=ctx["admin"])).status_code == 404
    assert (await client.post(f"{C}/{uuid.uuid4()}/apply-now", headers=ctx["admin"])).status_code == 404


async def test_apply_now_success(client, ctx, db_session):
    op1, op2 = await _conflict(client, ctx)
    await _free_equipment(client, ctx, op1)
    exports = await _count(db_session, ExportEvent)
    d = (await client.get(f"{C}/{op2['op_id']}", headers=ctx["admin"])).json()
    assert d["apply_now_possible"] is True
    r = await client.post(f"{C}/{op2['op_id']}/apply-now", headers=ctx["admin"])
    assert r.status_code == 200, r.text
    out = r.json()
    new_id = uuid.UUID(out["new_op_id"])
    assert new_id != uuid.UUID(op2["op_id"]) and out["resolution"] == "applied_as"
    assert await _count(db_session, ExportEvent) == exports + 1
    # The transaction keeps the ORIGINAL dispatch op_id; new_op_id is the ledger row.
    assert out["transaction_id"] == op2["op_id"]
    tx = (await db_session.execute(select(BorrowTransaction).where(BorrowTransaction.id == uuid.UUID(op2["op_id"])))).scalar_one()
    assert str(tx.borrower_user_id) == ctx["staff_id"]  # recorded operator = original
    eq = await db_session.get(Equipment, uuid.UUID(ctx["eq"]))
    await db_session.refresh(eq)
    assert eq.status == EquipmentStatus.ISSUED_TO_WARD
    borrow_log = (await db_session.execute(select(AuditLog).where(AuditLog.action == "borrow", AuditLog.entity_id == uuid.UUID(op2["op_id"])))).scalar_one()
    assert str(borrow_log.user_id) == ctx["admin_id"]
    assert borrow_log.after_data["original_user_id"] == ctx["staff_id"] and borrow_log.after_data["resolves_op_id"] == op2["op_id"]
    hist = (await db_session.execute(
        select(EquipmentStatusHistory).where(EquipmentStatusHistory.equipment_id == eq.id).order_by(EquipmentStatusHistory.changed_at.desc())
    )).scalars().first()
    assert str(hist.changed_by_user_id) == ctx["admin_id"]
    res = (await db_session.execute(select(AuditLog).where(AuditLog.action == "sync_conflict_resolved"))).scalar_one()
    assert str(res.user_id) == ctx["admin_id"] and res.after_data["new_op_id"] == str(new_id)
    orig = (await db_session.execute(select(ClientOperation).where(ClientOperation.op_id == uuid.UUID(op2["op_id"])))).scalar_one()
    await db_session.refresh(orig)
    assert orig.status == "resolved" and orig.resolution == "applied_as" and orig.resolution_note == str(new_id)
    assert orig.transaction_id == uuid.UUID(op2["op_id"])
    assert str(orig.resolved_by) == ctx["admin_id"] and orig.user_id == uuid.UUID(ctx["staff_id"])
    new_row = (await db_session.execute(select(ClientOperation).where(ClientOperation.op_id == new_id))).scalar_one()
    assert new_row.transaction_id == uuid.UUID(op2["op_id"])
    assert new_row.status == "applied" and str(new_row.submitted_by_user_id) == ctx["admin_id"]
    # second apply cannot double-apply
    assert (await client.post(f"{C}/{op2['op_id']}/apply-now", headers=ctx["admin"])).status_code == 409
    assert await _count(db_session, ExportEvent) == exports + 1


async def test_apply_now_still_conflicting_stays_conflict(client, ctx, db_session):
    _, op2 = await _conflict(client, ctx)
    exports, txs = await _count(db_session, ExportEvent), await _count(db_session, BorrowTransaction)
    r = await client.post(f"{C}/{op2['op_id']}/apply-now", headers=ctx["staff"])
    assert r.status_code == 409 and r.json()["code"] == "SYNC_APPLY_FAILED"
    row = (await db_session.execute(select(ClientOperation).where(ClientOperation.op_id == uuid.UUID(op2["op_id"])))).scalar_one()
    await db_session.refresh(row)
    assert row.status == "conflict" and row.resolved_by is None and row.resolution_note == "apply_failed:DISPATCH_STATUS_WARNING"
    assert await _count(db_session, ExportEvent) == exports and await _count(db_session, BorrowTransaction) == txs
    assert await _count(db_session, AuditLog, AuditLog.action == "sync_conflict_resolved") == 0
    # the reason is refreshed when the cause changes (ward vanished from payload)
    await db_session.execute(update(Equipment).values(status=EquipmentStatus.AVAILABLE_AT_POOL))
    await db_session.execute(update(ClientOperation).where(ClientOperation.op_id == uuid.UUID(op2["op_id"])).values(
        payload={"op_type": "dispatch", "dispatch": {**row.payload["dispatch"], "ward_id": str(uuid.uuid4())}}))
    await db_session.commit()
    r = await client.post(f"{C}/{op2['op_id']}/apply-now", headers=ctx["staff"])
    assert r.status_code == 409
    await db_session.refresh(row)
    assert row.status == "conflict" and row.result_code == "INVALID_INPUT"


async def test_apply_now_receipt(client, ctx, db_session):
    op1 = dispatch_op(ctx["staff_id"], ctx["eq"], ctx["ward"], seq=1)
    await _send(client, ctx["staff"], op1)
    # expired pending receipt becomes reviewable, then applies against the now-known tx
    rc = receipt_op(ctx["staff_id"], str(uuid.uuid4()), seq=2)
    await _send(client, ctx["staff"], rc)
    await db_session.execute(update(ClientOperation).where(ClientOperation.op_id == uuid.UUID(rc["op_id"]))
        .values(first_seen_at=datetime.now(timezone.utc) - timedelta(hours=49)))
    await db_session.commit()
    await db_session.execute(update(ClientOperation).where(ClientOperation.op_id == uuid.UUID(rc["op_id"])).values(
        payload={"op_type": "receipt", "receipt": {"transaction_id": op1["op_id"], "receipt_outcome": "defective", "notes": None}}))
    await db_session.commit()
    r = await client.post(f"{C}/{rc['op_id']}/apply-now", headers=ctx["admin"])
    assert r.status_code == 200, r.text
    tx = await db_session.get(BorrowTransaction, uuid.UUID(op1["op_id"]))
    await db_session.refresh(tx)
    assert tx.status.value == "closed" and str(tx.received_by_user_id) == ctx["staff_id"]
    eq = await db_session.get(Equipment, uuid.UUID(ctx["eq"]))
    await db_session.refresh(eq)
    assert eq.status == EquipmentStatus.UNAVAILABLE_DEFECTIVE


async def test_op_too_old_uses_stored_occurred_at(client, ctx, db_session):
    op1, op2 = await _conflict(client, ctx)
    await _free_equipment(client, ctx, op1)
    old = datetime.now(timezone.utc) - timedelta(days=10)
    await db_session.execute(update(ClientOperation).where(ClientOperation.op_id == uuid.UUID(op2["op_id"]))
        .values(result_code="OP_TOO_OLD", occurred_at=old))
    await db_session.commit()
    # relational guard: the latest receipt of this equipment is newer -> clamped up to it
    r = await client.post(f"{C}/{op2['op_id']}/apply-now", headers=ctx["admin"])
    assert r.status_code == 200, r.text
    tx = await db_session.get(BorrowTransaction, uuid.UUID(r.json()["transaction_id"]))
    last = (await db_session.execute(select(func.max(BorrowTransaction.returned_at)))).scalar_one()
    assert tx.borrowed_at.replace(tzinfo=timezone.utc) >= old and tx.borrowed_at.replace(tzinfo=timezone.utc) >= last.replace(tzinfo=timezone.utc)


async def test_op_too_old_unclamped_when_no_guard(client, ctx, db_session):
    eq = ctx["eq"]
    bad = dispatch_op(ctx["staff_id"], str(uuid.uuid4()), ctx["ward"], seq=1)
    await _send(client, ctx["staff"], bad)  # EQUIPMENT_NOT_FOUND conflict
    old = datetime.now(timezone.utc) - timedelta(days=10)
    body = {"op_type": "dispatch", "dispatch": {**bad["dispatch"], "equipment_id": eq}}
    await db_session.execute(update(ClientOperation).where(ClientOperation.op_id == uuid.UUID(bad["op_id"]))
        .values(result_code="OP_TOO_OLD", occurred_at=old, payload=body))
    await db_session.commit()
    d = (await client.get(f"{C}/{bad['op_id']}", headers=ctx["admin"])).json()
    assert d["occurred_at"] is not None and d["result_code"] == "OP_TOO_OLD"
    r = await client.post(f"{C}/{bad['op_id']}/apply-now", headers=ctx["admin"])
    assert r.status_code == 200, r.text
    tx = await db_session.get(BorrowTransaction, uuid.UUID(r.json()["transaction_id"]))
    assert abs(tx.borrowed_at.replace(tzinfo=timezone.utc) - old) < timedelta(seconds=1)


async def test_apply_now_dispatch_then_offline_receipt_applies(client, ctx, db_session):
    """B1: a receipt referencing the ORIGINAL dispatch op_id must resolve
    after the conflicted dispatch is applied now."""
    op1, op2 = await _conflict(client, ctx)
    await _free_equipment(client, ctx, op1)
    r = await client.post(f"{C}/{op2['op_id']}/apply-now", headers=ctx["admin"])
    assert r.status_code == 200, r.text
    rc = receipt_op(ctx["staff_id"], op2["op_id"], seq=10)
    res = (await _send(client, ctx["staff"], rc))[0]
    assert res["result"] == "applied", res
    tx = await db_session.get(BorrowTransaction, uuid.UUID(op2["op_id"]))
    await db_session.refresh(tx)
    assert tx.returned_at is not None


async def _too_old(client, ctx, seq, eq=None):
    op = dispatch_op(ctx["staff_id"], eq or ctx["eq"], ctx["ward"], seq=seq)
    op["occurred_at_local"] = (datetime.now(timezone.utc) - timedelta(days=8)).isoformat().replace("+00:00", "Z")
    res = (await _send(client, ctx["staff"], op))[0]
    assert res["result"] == "conflict" and res["code"] == OP_TOO_OLD_CODE
    return op


async def test_real_op_too_old_listed_dismissed_and_applied(client, ctx, db_session):
    a = await _too_old(client, ctx, 1)
    body = (await client.get(C, headers=ctx["staff"])).json()
    assert [i["op_id"] for i in body["items"]] == [a["op_id"]]
    assert body["items"][0]["result_code"] == OP_TOO_OLD_CODE
    r = await client.post(f"{C}/{a['op_id']}/dismiss", headers=ctx["staff"], json={"reason": "not_real"})
    assert r.status_code == 200, r.text
    assert (await client.get(C, headers=ctx["staff"])).json()["total"] == 0
    # a second too-old op is applied now (equipment is still available)
    b = await _too_old(client, ctx, 2)
    r = await client.post(f"{C}/{b['op_id']}/apply-now", headers=ctx["staff"])
    assert r.status_code == 200, r.text
    assert r.json()["transaction_id"] == b["op_id"]
    eq = await db_session.get(Equipment, uuid.UUID(ctx["eq"]))
    await db_session.refresh(eq)
    assert eq.status == EquipmentStatus.ISSUED_TO_WARD


# ---- D20: bulk dismiss of Legacy Sheet Sync conflicts

BULK = f"{C}/dismiss-sheet-sync"


async def test_bulk_dismiss_sheet_sync_only_that_device_audited_individually(client, ctx, db_session):
    from app.services.legacy_sheet_sync.runner import DEVICE_ID

    await _send(client, ctx["staff"], dispatch_op(ctx["staff_id"], ctx["eq"], ctx["ward"], seq=1))
    sheet = [dispatch_op(ctx["staff_id"], ctx["eq"], ctx["ward"], seq=s) for s in (2, 3)]
    for o in sheet:
        await _send(client, ctx["staff"], o)
    other = dispatch_op(ctx["staff_id"], ctx["eq"], ctx["ward"], seq=4)
    await _send(client, ctx["staff"], other)
    await db_session.execute(
        update(ClientOperation).where(ClientOperation.op_id.in_([uuid.UUID(o["op_id"]) for o in sheet]))
        .values(device_id=DEVICE_ID)
    )
    await db_session.commit()
    assert (await client.post(BULK, headers=ctx["staff"], json={})).status_code == 403
    assert (await client.get(f"{C}/sheet-sync-count", headers=ctx["staff"])).status_code == 403
    assert (await client.get(f"{C}/sheet-sync-count", headers=ctx["admin"])).json() == {"count": 2}
    assert (await client.post(BULK, headers=ctx["admin"], json={"result_code": "NOPE"})).json()["dismissed"] == 0
    txs_before = await _count(db_session, BorrowTransaction)
    r = await client.post(BULK, headers=ctx["admin"], json={})
    assert r.status_code == 200 and r.json()["dismissed"] == 2
    assert await _count(db_session, BorrowTransaction) == txs_before  # nothing applied
    db_session.expire_all()
    rows = (await db_session.execute(select(ClientOperation).where(ClientOperation.status == "resolved"))).scalars().all()
    assert {str(x.op_id) for x in rows} == {o["op_id"] for o in sheet}
    assert await _count(db_session, AuditLog, AuditLog.action == AUDIT_ACTION_SYNC_CONFLICT_RESOLVED) == 2
    assert (await client.get(f"{C}/sheet-sync-count", headers=ctx["admin"])).json() == {"count": 0}
    left = (await client.get(C, headers=ctx["staff"])).json()
    assert [i["op_id"] for i in left["items"]] == [other["op_id"]]


# ---- reopen of dismissed conflicts

REOPEN_BULK = f"{C}/reopen-sheet-sync"


async def _make_sheet(client, ctx, db_session, seqs=(2, 3)):
    from app.services.legacy_sheet_sync.runner import DEVICE_ID

    await _send(client, ctx["staff"], dispatch_op(ctx["staff_id"], ctx["eq"], ctx["ward"], seq=1))
    ops = [dispatch_op(ctx["staff_id"], ctx["eq"], ctx["ward"], seq=s) for s in seqs]
    for o in ops:
        await _send(client, ctx["staff"], o)
    await db_session.execute(
        update(ClientOperation).where(ClientOperation.op_id.in_([uuid.UUID(o["op_id"]) for o in ops]))
        .values(device_id=DEVICE_ID)
    )
    await db_session.commit()
    return ops


async def test_reopen_single_restores_state_audits_and_counts(client, ctx, db_session):
    op1, op2 = await _conflict(client, ctx)
    oid = op2["op_id"]
    assert (await client.post(f"{C}/{oid}/dismiss", headers=ctx["admin"], json={"reason": "not_real"})).status_code == 200
    assert (await client.get(C, headers=ctx["staff"])).json()["total"] == 0
    dismissed = (await client.get(C, headers=ctx["staff"], params={"status": "dismissed"})).json()
    assert [i["op_id"] for i in dismissed["items"]] == [oid]
    url = f"{C}/{oid}/reopen"
    assert (await client.post(url, headers=ctx["staff"], json={"reason": "x"})).status_code == 403
    assert (await client.post(url, headers=ctx["admin"], json={})).status_code == 422
    r = await client.post(url, headers=ctx["admin"], json={"reason": "dismissed by mistake"})
    assert r.status_code == 200 and r.json()["status"] == "conflict"
    db_session.expire_all()
    row = (await db_session.execute(select(ClientOperation).where(ClientOperation.op_id == uuid.UUID(oid)))).scalar_one()
    assert row.status == "conflict" and row.resolution is None and row.resolved_by is None
    assert row.resolved_at is None and row.resolution_note is None
    assert (await client.get(C, headers=ctx["staff"])).json()["total"] == 1
    assert (await client.get(C, headers=ctx["staff"], params={"status": "dismissed"})).json()["total"] == 0
    logs = (await db_session.execute(select(AuditLog).where(AuditLog.action == "sync_conflict_reopened"))).scalars().all()
    assert len(logs) == 1 and str(logs[0].entity_id) == oid and logs[0].user_id == uuid.UUID(ctx["admin_id"])
    assert logs[0].after_data["reason"] == "dismissed by mistake" and logs[0].before_data["resolution"] == "dismissed"
    assert await _count(db_session, AuditLog, AuditLog.action == AUDIT_ACTION_SYNC_CONFLICT_RESOLVED) == 1  # history kept
    # no longer dismissed -> refused
    assert (await client.post(url, headers=ctx["admin"], json={"reason": "again"})).status_code == 409


async def test_reopen_refuses_applied_and_resolved_ops(client, ctx, db_session):
    op1, op2 = await _conflict(client, ctx)
    # applied op (op1) is refused
    r = await client.post(f"{C}/{op1['op_id']}/reopen", headers=ctx["admin"], json={"reason": "x"})
    assert r.status_code == 409
    # resolved by apply-now (not dismissed) is refused
    await _free_equipment(client, ctx, op1)
    assert (await client.post(f"{C}/{op2['op_id']}/apply-now", headers=ctx["admin"])).status_code == 200
    r = await client.post(f"{C}/{op2['op_id']}/reopen", headers=ctx["admin"], json={"reason": "x"})
    assert r.status_code == 409
    assert await _count(db_session, AuditLog, AuditLog.action == "sync_conflict_reopened") == 0


async def test_reopen_bulk_sheet_sync(client, ctx, db_session):
    await _make_sheet(client, ctx, db_session)
    assert (await client.post(BULK, headers=ctx["admin"], json={})).json()["dismissed"] == 2
    assert (await client.get(f"{C}/sheet-sync-count", headers=ctx["admin"])).json() == {"count": 0}
    assert (await client.post(REOPEN_BULK, headers=ctx["staff"], json={"reason": "x"})).status_code == 403
    assert (await client.post(REOPEN_BULK, headers=ctx["admin"], json={})).status_code == 422
    future = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
    r = await client.post(REOPEN_BULK, headers=ctx["admin"], json={"reason": "r", "since": future})
    assert r.json() == {"reopened": 0, "skipped": 0}
    r = await client.post(REOPEN_BULK, headers=ctx["admin"], json={"reason": "review again"})
    assert r.status_code == 200 and r.json() == {"reopened": 2, "skipped": 0}
    assert (await client.get(f"{C}/sheet-sync-count", headers=ctx["admin"])).json() == {"count": 2}
    assert (await client.get(C, headers=ctx["staff"])).json()["total"] == 2
    assert await _count(db_session, AuditLog, AuditLog.action == "sync_conflict_reopened") == 2
    assert (await client.post(REOPEN_BULK, headers=ctx["admin"], json={"reason": "r"})).json()["reopened"] == 0


async def test_redismiss_after_reopen_records_restored_status_and_reopens_again(client, ctx, db_session):
    _, op2 = await _conflict(client, ctx)
    oid = op2["op_id"]

    def dismiss():
        return client.post(f"{C}/{oid}/dismiss", headers=ctx["admin"], json={"reason": "not_real"})

    def reopen():
        return client.post(f"{C}/{oid}/reopen", headers=ctx["admin"], json={"reason": "again"})

    assert (await dismiss()).status_code == 200
    assert (await reopen()).status_code == 200
    r = await dismiss()
    assert r.status_code == 200 and r.json()["resolution"] == "dismissed"
    logs = (
        await db_session.execute(
            select(AuditLog).where(AuditLog.action == AUDIT_ACTION_SYNC_CONFLICT_RESOLVED).order_by(AuditLog.created_at)
        )
    ).scalars().all()
    assert len(logs) == 2
    assert all(entry.before_data["status"] == "conflict" for entry in logs)  # restored status recorded
    r = await reopen()
    assert r.status_code == 200 and r.json()["status"] == "conflict"
    assert await _count(db_session, AuditLog, AuditLog.action == "sync_conflict_reopened") == 2


async def test_apply_now_succeeds_on_reopened_op(client, ctx, db_session):
    op1, op2 = await _conflict(client, ctx)
    oid = op2["op_id"]
    assert (await client.post(f"{C}/{oid}/dismiss", headers=ctx["admin"], json={"reason": "not_real"})).status_code == 200
    assert (await client.post(f"{C}/{oid}/reopen", headers=ctx["admin"], json={"reason": "retry"})).status_code == 200
    await _free_equipment(client, ctx, op1)
    r = await client.post(f"{C}/{oid}/apply-now", headers=ctx["admin"])
    assert r.status_code == 200 and r.json()["resolution"] == "applied_as"
    assert (await client.get(C, headers=ctx["staff"])).json()["total"] == 0


async def test_second_reopen_fails_not_dismissed(client, ctx, db_session):
    _, op2 = await _conflict(client, ctx)
    oid = op2["op_id"]
    assert (await client.post(f"{C}/{oid}/dismiss", headers=ctx["admin"], json={"reason": "not_real"})).status_code == 200
    url = f"{C}/{oid}/reopen"
    assert (await client.post(url, headers=ctx["admin"], json={"reason": "one"})).status_code == 200
    r = await client.post(url, headers=ctx["admin"], json={"reason": "two"})
    assert r.status_code == 409 and r.json()["code"] == "SYNC_OP_NOT_RESOLVABLE"
    assert await _count(db_session, AuditLog, AuditLog.action == "sync_conflict_reopened") == 1


async def test_reopen_count_preview_and_resolved_window_filter(client, ctx, db_session):
    await _make_sheet(client, ctx, db_session)
    url = f"{C}/reopen-sheet-sync-count"
    assert (await client.get(url, headers=ctx["staff"])).status_code == 403
    assert (await client.get(url, headers=ctx["admin"])).json() == {"count": 0}  # nothing dismissed yet
    assert (await client.post(BULK, headers=ctx["admin"], json={})).json()["dismissed"] == 2
    assert (await client.get(url, headers=ctx["admin"])).json() == {"count": 2}
    past = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    future = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
    assert (await client.get(url, headers=ctx["admin"], params={"since": past})).json() == {"count": 2}
    assert (await client.get(url, headers=ctx["admin"], params={"since": future})).json() == {"count": 0}
    # preview matches what bulk reopen does
    r = await client.get(C, headers=ctx["admin"], params={"status": "dismissed", "resolved_from": future})
    assert r.json()["total"] == 0
    r = await client.get(C, headers=ctx["admin"], params={"status": "dismissed", "resolved_from": past, "resolved_to": future})
    body = r.json()
    assert body["total"] == 2 and body["items"][0]["resolved_by"]["id"] == ctx["admin_id"]
    assert body["items"][0]["resolved_at"] is not None
