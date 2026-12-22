"""A repeated confirm after a lost answer is answered, not recorded twice (Owner 2026-12-22)."""
import uuid

import pytest
from sqlalchemy import func, select

from app.models.audit import AuditLog
from app.models.client_operation import ClientOperation
from app.models.export import ExportEvent
from app.models.transaction import BorrowTransaction
from tests.test_pr25e_b2_sync_ops import _send, _user, dispatch_op, receipt_op
from tests.test_pr27_28_backend import CRYO, STD, _equipment, ctx  # noqa: F401

pytestmark = pytest.mark.asyncio
DISPATCH = "/api/v1/transactions/dispatch-batch"
RECEIPT = "/api/v1/transactions/receipt-batch"


async def _counts(db) -> tuple[int, int, int]:
    n = [
        (await db.execute(select(func.count()).select_from(m))).scalar_one() for m in (BorrowTransaction, ExportEvent)
    ]
    audits = (
        await db.execute(select(func.count()).select_from(AuditLog).where(AuditLog.entity_type == "borrow_transaction"))
    ).scalar_one()
    return n[0], n[1], audits


async def _post(client, headers, url, body):
    r = await client.post(url, headers=headers, json=body)
    assert r.status_code == 200, r.text
    return r.json()["results"]


def _dispatch_body(ctx, eq, cid, **item):  # noqa: F811
    return {
        "ward_id": ctx["ward_a"],
        "ward_contact_name": "Khun A",
        "note": "urgent 10",
        "items": [{"equipment_id": eq, "client_id": cid, "checks": STD, **item}],
    }


async def test_repeated_dispatch_returns_the_first_save(client, ctx, db_session):  # noqa: F811
    eq = await _equipment(client, ctx["admin"], "sr1", ctx["std_cat"])
    cid = str(uuid.uuid4())
    body = _dispatch_body(ctx, eq, cid)
    first = (await _post(client, ctx["staff"], DISPATCH, body))[0]
    assert first["ok"] and first["transaction_id"] == cid
    before = await _counts(db_session)
    again = (await _post(client, ctx["staff"], DISPATCH, body))[0]
    assert again == first
    # Also when the operator acknowledged a warning: it must not re-dispatch over its own save.
    ack = _dispatch_body(ctx, eq, cid, acknowledge_status_warning=True)
    assert (await _post(client, ctx["staff"], DISPATCH, ack))[0] == first
    assert await _counts(db_session) == before


async def test_changed_or_foreign_dispatch_is_not_reported_as_saved(client, ctx, db_session):  # noqa: F811
    eq = await _equipment(client, ctx["admin"], "sr2", ctx["std_cat"])
    cid = str(uuid.uuid4())
    body = _dispatch_body(ctx, eq, cid)
    assert (await _post(client, ctx["staff"], DISPATCH, body))[0]["ok"]
    before = await _counts(db_session)
    variants = [
        {**body, "ward_id": ctx["ward_b"]},
        {**body, "ward_contact_name": "Khun B"},
        {**body, "note": "other"},
        {**body, "note": None},
        {**body, "note": "urge"},
        _dispatch_body(ctx, eq, cid, checks={**STD, "clamp_ok": False}),
        _dispatch_body(ctx, eq, str(uuid.uuid4())),
    ]
    for v in variants:
        res = (await _post(client, ctx["staff"], DISPATCH, v))[0]
        assert not res["ok"] and res["error"]["code"] == "DISPATCH_STATUS_WARNING", v
    # Another user, same id.
    assert not (await _post(client, ctx["admin"], DISPATCH, body))[0]["ok"]
    # A reused id for another device is refused, not a server error.
    eq2 = await _equipment(client, ctx["admin"], "sr3", ctx["std_cat"])
    res = (await _post(client, ctx["staff"], DISPATCH, _dispatch_body(ctx, eq2, cid)))[0]
    assert not res["ok"] and res["error"]["status"] < 500
    assert await _counts(db_session) == before


async def test_repeated_receipt_returns_the_first_save(client, ctx, db_session):  # noqa: F811
    eq = await _equipment(client, ctx["admin"], "sr4", ctx["cryo_cat"])
    d = _dispatch_body(ctx, eq, str(uuid.uuid4()), checks={**CRYO, "cuffs": {"knee": 2}})
    tx = (await _post(client, ctx["staff"], DISPATCH, d))[0]["transaction_id"]
    body = {
        "ward_id": ctx["ward_b"],
        "ward_contact_name": "Khun R",
        "note": "back",
        "items": [{"transaction_id": tx, "receipt_outcome": "usable", "checks": CRYO, "cuffs_returned": {"knee": 1}}],
    }
    first = (await _post(client, ctx["staff"], RECEIPT, body))[0]
    assert first["ok"] and first["cuffs_outstanding"]["knee"] == 1
    before = await _counts(db_session)
    assert (await _post(client, ctx["staff"], RECEIPT, body))[0] == first
    item = body["items"][0]
    for v in (
        {**body, "ward_id": ctx["ward_a"]},
        {**body, "note": None},
        {**body, "note": "urgent"},  # text of the dispatch note, not of this receipt
        {**body, "items": [{**item, "cuffs_returned": {"knee": 0}}]},
        {**body, "items": [{**item, "receipt_outcome": "defective", "defect_reason": "x"}]},
    ):
        assert (await _post(client, ctx["staff"], RECEIPT, v))[0]["error"]["code"] == "TRANSACTION_ALREADY_RETURNED"
    assert (await _post(client, ctx["admin"], RECEIPT, body))[0]["error"]["code"] == "TRANSACTION_ALREADY_RETURNED"
    assert await _counts(db_session) == before


async def test_entry_queued_offline_after_a_saved_online_confirm_is_applied(client, ctx, db_session):  # noqa: F811
    staff = await _user(client, ctx["staff"])
    eq = await _equipment(client, ctx["admin"], "sr5", ctx["std_cat"])
    cid = str(uuid.uuid4())
    body = {"ward_id": ctx["ward_a"], "items": [{"equipment_id": eq, "client_id": cid, "checks": STD}]}
    assert (await _post(client, ctx["staff"], DISPATCH, body))[0]["ok"]
    before = await _counts(db_session)

    op = dispatch_op(staff, eq, ctx["ward_a"], op_id=cid, dispatch_checks=STD)
    del op["dispatch"]["dispatch_type"]
    res = (await _send(client, ctx["staff"], op))[0]
    assert (res["result"], res["transaction_id"]) == ("applied", cid)
    assert (await _send(client, ctx["staff"], op))[0]["result"] in ("applied", "duplicate")

    r_item = {"transaction_id": cid, "receipt_outcome": "usable"}
    assert (await _post(client, ctx["staff"], RECEIPT, {"items": [r_item]}))[0]["ok"]
    after_receipt = await _counts(db_session)
    rop = receipt_op(staff, cid)
    assert (await _send(client, ctx["staff"], rop))[0]["result"] == "applied"
    # A second queued receipt is a second entry, not the same one: still for review.
    assert (await _send(client, ctx["staff"], receipt_op(staff, cid, seq=3)))[0]["result"] == "conflict"

    assert before[0] == after_receipt[0] == (await _counts(db_session))[0]
    assert await _counts(db_session) == after_receipt
    rows = (await db_session.execute(select(ClientOperation.status))).scalars().all()
    assert sorted(rows) == ["applied", "applied", "conflict"]


async def test_hn_must_match(client, ctx, db_session, monkeypatch):  # noqa: F811
    from cryptography.fernet import Fernet

    from app.core.config import settings

    monkeypatch.setattr(settings, "HN_ENCRYPTION_KEY", Fernet.generate_key().decode())
    eq = await _equipment(client, ctx["admin"], "sr6", ctx["std_cat"])
    cid = str(uuid.uuid4())
    first = (await _post(client, ctx["staff"], DISPATCH, _dispatch_body(ctx, eq, cid, hn="TEST1")))[0]
    assert first["ok"]
    assert (await _post(client, ctx["staff"], DISPATCH, _dispatch_body(ctx, eq, cid, hn="TEST1")))[0] == first
    for v in (_dispatch_body(ctx, eq, cid, hn="TEST2"), _dispatch_body(ctx, eq, cid)):
        res = (await _post(client, ctx["staff"], DISPATCH, v))[0]
        assert not res["ok"] and "TEST" not in str(res)


async def test_online_save_committing_while_the_queued_copy_runs_is_not_a_conflict(client, ctx, db_session, monkeypatch):  # noqa: F811
    from app.services import sync_service

    staff = await _user(client, ctx["staff"])
    eq = await _equipment(client, ctx["admin"], "sr7", ctx["std_cat"])
    cid = str(uuid.uuid4())
    body = {"ward_id": ctx["ward_a"], "items": [{"equipment_id": eq, "client_id": cid, "checks": STD}]}
    assert (await _post(client, ctx["staff"], DISPATCH, body))[0]["ok"]
    real, calls = sync_service._saved_online, []

    async def late(*a):
        calls.append(1)
        return None if len(calls) == 1 else await real(*a)  # not visible yet at the first look

    monkeypatch.setattr(sync_service, "_saved_online", late)
    op = dispatch_op(staff, eq, ctx["ward_a"], op_id=cid, dispatch_checks=STD)
    del op["dispatch"]["dispatch_type"]
    assert (await _send(client, ctx["staff"], op))[0]["result"] == "applied"
    assert len(calls) == 2


async def test_review_can_apply_an_edited_copy_whose_id_is_taken(client, ctx, db_session):  # noqa: F811
    staff = await _user(client, ctx["staff"])
    eq = await _equipment(client, ctx["admin"], "sr8", ctx["std_cat"])
    cid = str(uuid.uuid4())
    body = {"ward_id": ctx["ward_a"], "items": [{"equipment_id": eq, "client_id": cid, "checks": STD}]}
    assert (await _post(client, ctx["staff"], DISPATCH, body))[0]["ok"]
    op = dispatch_op(staff, eq, ctx["ward_b"], op_id=cid, dispatch_checks=STD)
    del op["dispatch"]["dispatch_type"]
    assert (await _send(client, ctx["staff"], op))[0]["result"] == "conflict"
    done = {"items": [{"transaction_id": cid, "receipt_outcome": "usable"}]}
    assert (await _post(client, ctx["staff"], RECEIPT, done))[0]["ok"]
    r = await client.post(
        f"/api/v1/sync/conflicts/{cid}/apply-now", headers=ctx["admin"]
    )
    assert r.status_code == 200, r.text
    rows = (await db_session.execute(select(BorrowTransaction).where(BorrowTransaction.equipment_id == uuid.UUID(eq)))).scalars().all()
    assert sorted(str(t.ward_id) for t in rows) == sorted([ctx["ward_a"], ctx["ward_b"]])
