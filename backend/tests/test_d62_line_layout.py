"""D62: per-user, per-cut-off Standby LINE layout."""
import io
import uuid

import pytest
from openpyxl import load_workbook
from sqlalchemy import select

from app.models.audit import AuditLog
from app.models.equipment import EQUIPMENT_SOURCE_DEMO, EquipmentStatus
from app.models.standby_summary import StandbyLineLayout
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY
from app.services import standby_line_layout_service as lsvc
from tests.conftest import auth_headers as _auth_headers
from tests.test_perf_equipment_lists import count_queries
from tests.test_pr34_standby import (
    _tx,
    at,
    _baseline,
    _eq,
    _get,
    _scenario,
    _synthetic_summary,
    expected_line_text,
)

URL = "/api/v1/standby-summary/layout"


def _b(key, **kw):
    return {"type": "builtin", "key": key, **kw}


def _t(text=""):
    return {"type": "text", "text": text}


async def _text(client, h, cutoff="night"):
    r = await _get(client, h, cutoff, "/text")
    assert r.status_code == 200, r.text
    return r.text


async def _put(client, h, cutoff, layout):
    return await client.put(URL, headers=h, json={"cutoff": cutoff, "layout": layout})


# ------------------------------------------------------------------ default == D36


@pytest.mark.parametrize("cutoff,date_text", [("day", "01/12/2026"), ("night", "1/12/2026")])
def test_default_layout_renders_the_d36_template_byte_for_byte(cutoff, date_text):
    s = _synthetic_summary(cutoff)
    text = lsvc.render_layout(s, lsvc.default_layout(cutoff))
    if cutoff == "day":
        wards = {"W6A": 1, "W7A": 2, "W8A": 3, "W9A": 4, "W10A": 5, "W11A": 6, "W4B": 7, "W5B": 8, "W6B": 9,
                 "ICU3": 10, "RR": 11, "ER": 12}
    else:
        wards = {"W6": 1, "W7": 2, "W8": 3, "W9": 4, "W10": 5, "W11": 6, "W4 B": 7, "W5 B": 8, "W6 B": 9,
                 "ICU 3": 10, "RR": 11, "ER": 12, "GI": 13, "HEMO": 14, "MED": 15, "ONCO": 16, "PED": 17}
    assert text == expected_line_text(cutoff, date_text, wards, bme=7, ready=0, chargers=0, clamps=5, pin=31, pret=6)


async def test_no_saved_layout_gives_the_old_output_for_both_cutoffs(client, seeded_users, db_session):
    await _scenario(db_session)
    await _baseline(db_session)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    assert await _text(client, staff, "night") == expected_line_text(
        "night", "28/7/2026", {"W5": 2}, bme=3, ready=3, chargers=8, clamps=4, pin=1, pret=1
    )
    day = await _text(client, staff, "day")
    assert day.startswith("Infusion pump standby\n\n28/07/2026\n\n") and "W5A = 1 เครื่อง" in day
    got = (await client.get(URL, headers=staff, params={"cutoff": "day"})).json()
    assert got["is_default"] is True and got["layout"][0]["default_label"] == "Infusion pump standby"


# ------------------------------------------------------------------ rendering + storage


async def test_reorder_hide_rename_text_and_builtin_labels_render(client, seeded_users, db_session):
    await _scenario(db_session)
    await _baseline(db_session)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    layout = [
        _t("== สรุป =="),
        _b("ready", label="พร้อม"),
        {"type": "ward", "ward_key": "ward:Ward 5", "label": "หอ 5"},
        {"type": "ward", "ward_key": "ward:Ward 6", "visible": False},
        _b("charger_clamp", label="ชาร์จ", label2="แคลมป์"),
        _t(),
        _b("date"),
        _b("pneumatic_in_use", visible=True),
    ]
    r = await _put(client, staff, "night", layout)
    assert r.status_code == 200, r.text
    assert r.json()["is_default"] is False
    assert await _text(client, staff, "night") == "\n".join(
        ["== สรุป ==", "พร้อม 3 เครื่อง", "หอ 5 = 2 เครื่อง", "ชาร์จ = 8  แคลมป์ = 4", "", "28/7/2026",
         "เครื่องที่ใช้งานอยู่ ⏩ : 1"]
    )
    # Per cut-off: Day is untouched.
    assert (await _text(client, staff, "day")).startswith("Infusion pump standby")
    # Reload returns what was saved.
    got = (await client.get(URL, headers=staff, params={"cutoff": "night"})).json()
    assert got["layout"][1]["label"] == "พร้อม" and len(got["layout"]) == len(layout)


async def test_layouts_are_per_user(client, seeded_users, db_session):
    await _scenario(db_session)
    await _baseline(db_session)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)
    before_admin = await _text(client, admin, "night")
    assert (await _put(client, staff, "night", [_t("mine")])).status_code == 200
    assert await _text(client, staff, "night") == "mine"
    assert await _text(client, admin, "night") == before_admin
    assert (await client.get(URL, headers=admin, params={"cutoff": "night"})).json()["is_default"] is True
    rows = (await db_session.execute(select(StandbyLineLayout))).scalars().all()
    assert len(rows) == 1


async def test_d40_exclusion_applies_on_top_of_the_layout(client, seeded_users, db_session):
    await _scenario(db_session)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)
    layout = [{"type": "ward", "ward_key": "ward:Ward 5"}, {"type": "ward", "ward_key": "ward:Ward 6"}]
    await _put(client, staff, "night", layout)
    assert (await _text(client, staff)).startswith("W5 = 2")
    await client.put("/api/v1/settings/standby-line-wards", headers=admin,
                     json={"cutoff": "night", "excluded_ward_ids": ["ward:Ward 5"]})
    text = await _text(client, staff)
    assert "W5" not in text and "Ward 5" not in text and "= -" in text


async def test_category_lines_count_pool_devices_with_or_without_hn(client, seeded_users, db_session):
    w = await _scenario(db_session)
    demo = await _eq(db_session, w, w.infusion)  # available but a demo device: never counted
    demo.equipment_source = EQUIPMENT_SOURCE_DEMO
    # Dispatched before and returned AFTER the night cut-off (08:00): out at the cut-off though available now.
    late = await _eq(db_session, w, w.infusion)
    await _tx(db_session, w, late, w.w5a, at(27, 12), at(28, 9))
    await db_session.commit()
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    layout = [
        {"type": "category", "category_id": str(w.infusion.id), "measure": "available"},
        {"type": "category", "category_id": str(w.infusion.id), "measure": "out", "label": "ออก"},
        {"type": "category", "category_id": str(w.pneu.id), "measure": "out", "visible": False},
        {"type": "category", "category_id": str(w.other.id), "measure": "available"},
    ]
    assert (await _put(client, staff, "night", layout)).status_code == 200
    # Night 08:00, D36 rule: e3 (dispatched after the cut-off), e5, e6 are at the pool; the demo device is
    # excluded; out = e1, e2 (HN), e4 (HN added later) and `late` (returned after the cut-off).
    assert await _text(client, staff, "night") == "Infusion Pump = 3 เครื่อง\nออก = 4 เครื่อง\nMonitor = 1 เครื่อง"
    # Same layout saved for Day counts at 20:00 (e3 is out then).
    await _put(client, staff, "day", layout[:2])
    assert (await _text(client, staff, "day")).split("\n")[1] == "ออก = 4 เครื่อง"


async def test_renamed_category_follows_unless_labelled_and_missing_prints_dash(client, seeded_users, db_session):
    w = await _scenario(db_session)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    layout = [
        {"type": "category", "category_id": str(w.other.id), "measure": "available"},
        {"type": "category", "category_id": str(w.other.id), "measure": "available", "label": "จอ"},
        {"type": "category", "category_id": str(uuid.uuid4()), "measure": "out"},
    ]
    await _put(client, staff, "night", layout)
    w.other.name = "Monitors"
    await db_session.commit()
    assert await _text(client, staff) == "Monitors = 1 เครื่อง\nจอ = 1 เครื่อง\n- = - เครื่อง"


async def test_ward_line_follows_ward_id_after_rename_and_missing_ward_is_dash(client, seeded_users, db_session):
    w = await _scenario(db_session)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    layout = [
        {"type": "ward", "ward_key": "ward:Old Name", "ward_id": str(w.w5b.id)},
        {"type": "ward", "ward_key": "ward:Gone", "ward_id": str(uuid.uuid4()), "label": "หายไป"},
        {"type": "ward", "ward_key": "ward:Nowhere"},
    ]
    await _put(client, staff, "night", layout)
    lines = (await _text(client, staff)).split("\n")
    assert lines[0].startswith("W5B =") or lines[0].startswith("W5 B =")  # found by id, current row label
    assert lines[1] == "หายไป = - เครื่อง" and lines[2] == "Nowhere = - เครื่อง"


async def test_excel_line_sheet_uses_the_exporting_users_layout(client, seeded_users, db_session):
    await _scenario(db_session)
    await _baseline(db_session)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    admin = await _auth_headers(client, ROLE_ADMINISTRATOR)
    await _put(client, staff, "night", [_t("hello"), {"type": "ward", "ward_key": "ward:Ward 5"}])

    async def sheet(h):
        r = await client.get("/api/v1/reports/daily-summary.xlsx", headers=h, params={"date": "2026-07-28", "cutoff": "night"})
        assert r.status_code == 200, r.text
        return [row[0].value or "" for row in load_workbook(io.BytesIO(r.content))["ข้อความ LINE"].iter_rows()]

    assert await sheet(staff) == ["hello", "W5 = 2 เครื่อง"]
    assert await sheet(admin) == (await _text(client, admin)).split("\n")


async def test_reset_returns_to_default_and_save_reset_are_audited_without_text(client, seeded_users, db_session):
    await _scenario(db_session)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    default = await _text(client, staff)
    await _put(client, staff, "night", [_t("secret-ish free text")])
    r = await client.delete(URL, headers=staff, params={"cutoff": "night"})
    assert r.status_code == 200 and r.json()["is_default"] is True
    assert await _text(client, staff) == default
    assert (await db_session.execute(select(StandbyLineLayout))).scalars().all() == []
    rows = (await db_session.execute(select(AuditLog).where(AuditLog.entity_type == "standby_line_layout"))).scalars().all()
    assert sorted(a.action for a in rows) == ["create", "delete"]
    assert all("secret-ish" not in str(a.before_data) + str(a.after_data) for a in rows)
    # Reset when nothing is saved is a harmless no-op.
    assert (await client.delete(URL, headers=staff, params={"cutoff": "day"})).status_code == 200


@pytest.mark.parametrize(
    "bad",
    [
        [{"type": "nonsense"}],
        [{"type": "text", "text": "x", "hn": "123456"}],
        [{"type": "builtin", "key": "hn"}],
        [{"type": "builtin", "key": "bme", "patient_name": "x"}],
        [{"type": "text", "text": "x" * 201}],
        [{"type": "text", "text": "x"}] * 81,
        [{"type": "category", "category_id": "not-a-uuid", "measure": "out"}],
        [{"type": "category", "category_id": str(uuid.uuid4()), "measure": "patients"}],
        [{"type": "ward", "ward_key": "Ward 5"}],
        [{"type": "builtin", "key": "bme", "label": "y" * 81}],
        ["just a string"],
    ],
)
async def test_validation_rejects_junk(client, seeded_users, db_session, bad):
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    r = await _put(client, staff, "night", bad)
    assert r.status_code in (400, 422), r.text
    assert (await db_session.execute(select(StandbyLineLayout))).scalars().all() == []


async def test_bad_cutoff_and_role_are_rejected(client, seeded_users, db_session):
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    assert (await _put(client, staff, "noon", [])).status_code == 422
    ro = await _auth_headers(client, ROLE_READ_ONLY)
    assert (await client.get(URL, headers=ro, params={"cutoff": "night"})).status_code == 403
    assert (await _put(client, ro, "night", [])).status_code == 403


async def test_preview_renders_unsaved_layout_without_storing(client, seeded_users, db_session):
    await _scenario(db_session)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)
    body = {"date": "2026-07-28", "cutoff": "night", "layout": [_t("p"), {"type": "ward", "ward_key": "ward:Ward 5"}]}
    r = await client.post(URL + "/preview", headers=staff, json=body)
    assert r.status_code == 200 and r.text == "p\nW5 = 2 เครื่อง"
    assert (await db_session.execute(select(StandbyLineLayout))).scalars().all() == []
    body["layout"] = [{"type": "builtin", "key": "hn"}]
    assert (await client.post(URL + "/preview", headers=staff, json=body)).status_code in (400, 422)


async def test_category_counts_use_a_constant_number_of_queries(client, seeded_users, db_session, db_engine):
    w = await _scenario(db_session)
    staff = await _auth_headers(client, ROLE_EQUIPMENT_POOL_STAFF)

    async def n_queries(cats):
        layout = [{"type": "category", "category_id": str(c.id), "measure": m} for c in cats for m in ("available", "out")]
        await _put(client, staff, "night", layout)
        with count_queries(db_engine) as stmts:
            await _text(client, staff)
        return len(stmts)

    assert await n_queries([w.infusion]) == await n_queries([w.infusion, w.pneu, w.other])
