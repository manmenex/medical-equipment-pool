"""D28 edit-checks correction: audited edit of a transaction's accessory
checklist ticks / cuff counts through the borrow service."""
import pytest
from sqlalchemy import select

from app.models.cuff import TransactionCuff
from app.models.transaction import TransactionStatus
from tests.test_d28_corrections import (  # noqa: F401  (fixtures + helpers)
    _audits,
    _age,
    _dispatch,
    _long_ago,
    _post,
    _receive,
    _tx,
    ctx,
)

pytestmark = pytest.mark.asyncio

STD = {"kind": "standard", "screen_ok": False, "charger_ok": True, "clamp_ok": True}


async def test_edit_dispatch_checks_is_audited(client, ctx, db_session):
    tx = await _dispatch(client, ctx["staff"], ctx["eq1"], ctx["ward_a"])
    resp = await _post(client, ctx["staff"], tx["id"], "edit-checks", {"reason": "ติ๊กผิด", "checks": STD})
    assert resp.status_code == 200, resp.text
    assert resp.json()["transaction"]["dispatch_checks"]["screen_ok"] is False
    row = await _tx(db_session, tx["id"])
    assert row.dispatch_checks["screen_ok"] is False and row.status == TransactionStatus.OPEN
    audits = await _audits(db_session, "transaction_edit_checks")
    assert len(audits) == 1 and audits[0].after_data["reason"] == "ติ๊กผิด"


async def test_edit_receipt_checks_leaves_dispatch_checks(client, ctx, db_session):
    tx = await _dispatch(client, ctx["staff"], ctx["eq1"], ctx["ward_a"])
    await _receive(client, ctx["staff"], tx["id"])
    resp = await _post(client, ctx["staff"], tx["id"], "edit-checks", {"reason": "r", "checks": STD})
    assert resp.status_code == 200, resp.text
    row = await _tx(db_session, tx["id"])
    assert row.receipt_checks["screen_ok"] is False and row.dispatch_checks is None


async def test_edit_checks_requires_reason_and_matching_kind(client, ctx):
    tx = await _dispatch(client, ctx["staff"], ctx["eq1"], ctx["ward_a"])
    assert (await _post(client, ctx["staff"], tx["id"], "edit-checks", {"reason": " ", "checks": STD})).status_code == 422
    cryo = {"kind": "cryo_cuff"}
    resp = await _post(client, ctx["staff"], tx["id"], "edit-checks", {"reason": "r", "checks": cryo})
    assert resp.status_code in (400, 409, 422), resp.text


async def test_edit_checks_permissions_match_other_corrections(client, ctx, db_session):
    tx = await _dispatch(client, ctx["staff"], ctx["eq1"], ctx["ward_a"])
    body = {"reason": "r", "checks": STD}
    assert (await _post(client, ctx["ro"], tx["id"], "edit-checks", body)).status_code == 403
    resp = await _post(client, ctx["other"], tx["id"], "edit-checks", body)
    assert resp.status_code == 403 and resp.json()["code"] == "CORRECTION_NOT_PERMITTED"
    await _age(db_session, tx["id"], borrowed_at=_long_ago(days=2))
    assert (await _post(client, ctx["staff"], tx["id"], "edit-checks", body)).status_code == 403
    assert (await _post(client, ctx["admin"], tx["id"], "edit-checks", body)).status_code == 200


async def test_edit_checks_refused_for_voided_and_not_latest(client, ctx, db_session):
    tx = await _dispatch(client, ctx["staff"], ctx["eq1"], ctx["ward_a"])
    assert (await _post(client, ctx["staff"], tx["id"], "void", {"reason": "r"})).status_code == 200
    resp = await _post(client, ctx["staff"], tx["id"], "edit-checks", {"reason": "r", "checks": STD})
    assert resp.status_code == 409
    assert not await _audits(db_session, "transaction_edit_checks")


async def test_edit_cryo_cuff_counts_follow_the_ledger(client, ctx, db_session):
    cat = await client.post(
        "/api/v1/categories", headers=ctx["admin"], json={"name": "Cryo-Cuff EC"}
    )
    assert cat.status_code == 201, cat.text
    eq = await client.post(
        "/api/v1/equipment",
        headers=ctx["admin"],
        json={"equipment_name": "Cryo", "bcm_code": "BCM-CRY-EC", "category_id": cat.json()["id"]},
    )
    assert eq.status_code == 201, eq.text
    first = {"kind": "cryo_cuff", "cuffs": {"knee": 2}}
    tx = await _dispatch(client, ctx["staff"], eq.json()["id"], ctx["ward_a"], dispatch_checks=first)

    async def ledger():
        rows = (await db_session.execute(select(TransactionCuff).execution_options(populate_existing=True))).scalars().all()
        return {r.cuff_type: (r.issued_count, r.returned_count) for r in rows}

    edit = {"kind": "cryo_cuff", "cuffs": {"knee": 3, "ankle": 1}, "cuff_ok": False}
    assert (await _post(client, ctx["staff"], tx["id"], "edit-checks", {"reason": "r", "checks": edit})).status_code == 200
    assert await ledger() == {"knee": (3, 0), "ankle": (1, 0)}

    await _receive(client, ctx["staff"], tx["id"], receipt_checks={"kind": "cryo_cuff", "cuffs": {"knee": 3, "ankle": 1}})
    assert await ledger() == {"knee": (3, 3), "ankle": (1, 1)}
    ret = {"kind": "cryo_cuff", "cuffs": {"knee": 2, "ankle": 1}}
    assert (await _post(client, ctx["staff"], tx["id"], "edit-checks", {"reason": "r", "checks": ret})).status_code == 200
    assert await ledger() == {"knee": (3, 2), "ankle": (1, 1)}
    assert len(await _audits(db_session, "transaction_edit_checks")) == 2
