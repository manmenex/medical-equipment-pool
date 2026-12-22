"""D62 (Owner Governance 2026-12-15): per-user, per-cut-off Standby LINE text layout.

A layout is an ordered list of items. Without a saved layout the D36 template
(``default_layout``) applies; ``standby_summary_service.render_text`` is that default.
Only the LINE text (copy text and the Excel "ข้อความ LINE" sheet) uses a layout; the
Excel count columns and the Standby table never do. No patient data can be placed
in a layout: every item type is closed and unknown fields are rejected.
"""
import uuid
from datetime import date, datetime
from typing import Annotated, Literal, Union

from fastapi import Request
from pydantic import BaseModel, Field, TypeAdapter
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import (
    AUDIT_ACTION_CREATE,
    AUDIT_ACTION_DELETE,
    AUDIT_ACTION_UPDATE,
    AUDIT_ENTITY_STANDBY_LINE_LAYOUT,
    record_audit_event,
)
from app.models.equipment import EQUIPMENT_SOURCE_POOL, Equipment, EquipmentStatus
from app.models.master_data import EquipmentCategory
from app.models.standby_summary import StandbyLineLayout
from app.services import standby_summary_service as svc

MAX_ITEMS = 80
MAX_LABEL = 80
MAX_TEXT = 200

# builtin key -> (default label, default second label)
BUILTIN_DEFAULTS: dict[str, tuple[str, str | None]] = {
    "header": ("Infusion pump standby", None),
    "date": ("", None),
    "bme": ("BME = เครื่องใหม่", None),
    "ready": ("🟢พร้อมใช้งาน", None),
    "charger_clamp": ("สายชาร์จ", "Clamp"),
    "pneumatic_header": ("🟡 Pneumatic PUMP🟡", None),
    "pneumatic_in_use": ("เครื่องที่ใช้งานอยู่ ⏩ :", None),
    "pneumatic_returned": ("รับคืนเครื่องวันนี้ ⏩ :", None),
}
BuiltinKey = Literal[
    "header", "date", "bme", "ready", "charger_clamp", "pneumatic_header", "pneumatic_in_use", "pneumatic_returned"
]

_Label = Annotated[str | None, Field(default=None, max_length=MAX_LABEL)]


class WardItem(BaseModel):
    type: Literal["ward"]
    ward_key: str = Field(min_length=6, max_length=120, pattern=r"^ward:.+")
    ward_id: uuid.UUID | None = None
    label: _Label = None
    visible: bool = True
    model_config = {"extra": "forbid"}


class BuiltinItem(BaseModel):
    type: Literal["builtin"]
    key: BuiltinKey
    label: _Label = None
    label2: _Label = None  # charger_clamp only: the Clamp label
    visible: bool = True
    model_config = {"extra": "forbid"}


class CategoryItem(BaseModel):
    type: Literal["category"]
    category_id: uuid.UUID
    measure: Literal["available", "out"]
    label: _Label = None
    visible: bool = True
    model_config = {"extra": "forbid"}


class TextItem(BaseModel):
    type: Literal["text"]
    text: str = Field(default="", max_length=MAX_TEXT)
    visible: bool = True
    model_config = {"extra": "forbid"}


Item = Annotated[Union[WardItem, BuiltinItem, CategoryItem, TextItem], Field(discriminator="type")]
LayoutAdapter = TypeAdapter(Annotated[list[Item], Field(max_length=MAX_ITEMS)])


def validate_layout(raw: list) -> list[dict]:
    return [i.model_dump(mode="json") for i in LayoutAdapter.validate_python(raw)]


def template_label(cutoff: str, row_label: str) -> str | None:
    for printed, row in svc.LINE_WARD_TEMPLATES[cutoff]:
        if svc._n(row) == svc._n(row_label):
            return printed
    return None


def default_layout(cutoff: str) -> list[dict]:
    """The exact D36 template, as layout items (labels left null = the default)."""
    svc.validate_cutoff(cutoff)

    def b(key: str) -> dict:
        return {"type": "builtin", "key": key, "label": None, "label2": None, "visible": True}

    def blank() -> dict:
        return {"type": "text", "text": "", "visible": True}

    items = [b("header"), blank(), b("date"), blank()]
    for _printed, row in svc.LINE_WARD_TEMPLATES[cutoff]:
        items.append({"type": "ward", "ward_key": svc.ward_key(row), "ward_id": None, "label": None, "visible": True})
    if cutoff == "night":
        items.append(blank())
    items += [b("bme"), b("ready"), b("charger_clamp"), b("pneumatic_header"), b("pneumatic_in_use"), b("pneumatic_returned")]
    return items


def default_label(cutoff: str, item: dict) -> str | None:
    if item["type"] == "builtin":
        return BUILTIN_DEFAULTS[item["key"]][0] or None
    if item["type"] == "ward":
        return template_label(cutoff, item["ward_key"][len(svc.WARD_KEY_PREFIX):])
    return None


# --------------------------------------------------------------------------
# Rendering
# --------------------------------------------------------------------------


def _find_ward(summary: svc.StandbySummary, item: dict) -> svc.FieldValue | None:
    wid = item.get("ward_id")
    if wid:
        for w in summary.wards:
            if w.ward_id is not None and str(w.ward_id) == str(wid):
                return w
        return None
    label = svc._n(item["ward_key"][len(svc.WARD_KEY_PREFIX):])
    for w in summary.wards:
        if svc._n(w.label) == label:
            return w
    return None


def render_layout(
    summary: svc.StandbySummary,
    layout: list[dict],
    excluded_keys: frozenset[str] | set[str] = frozenset(),
    category_counts: dict[tuple[str, str], int | None] | None = None,
    category_names: dict[str, str] | None = None,
) -> str:
    """Render ``layout`` with the summary's effective values. A ward excluded by the shared
    D40 selection never prints, whatever the layout says. Ward lines print "-" for zero or
    missing; every other count prints the literal number ("-" only when unknown)."""
    category_counts = category_counts or {}
    category_names = category_names or {}
    cutoff = summary.cutoff
    lines: list[str] = []
    for it in layout:
        if not it.get("visible", True):
            continue
        t = it["type"]
        if t == "text":
            lines.append(it.get("text", ""))
        elif t == "ward":
            w = _find_ward(summary, it)
            if w is not None and w.key in excluded_keys:
                continue
            label = it.get("label") or template_label(cutoff, it["ward_key"][len(svc.WARD_KEY_PREFIX):]) or (
                (w.text_label or w.label) if w is not None else it["ward_key"][len(svc.WARD_KEY_PREFIX):]
            )
            lines.append(f"{label} = {svc._num(w.effective_value if w else None)} เครื่อง")
        elif t == "builtin":
            key = it["key"]
            d_label, d_label2 = BUILTIN_DEFAULTS[key]
            label = it.get("label") or d_label
            if key == "header" or key == "pneumatic_header":
                lines.append(label)
            elif key == "date":
                lines.append(svc._line_date(summary.summary_date, cutoff))
            elif key == "bme":
                lines.append(f"{label} {svc._lit(summary.bme_devices.effective_value)} เครื่อง")
            elif key == "ready":
                lines.append(f"{label} {svc._lit(summary.ready.effective_value)} เครื่อง")
            elif key == "charger_clamp":
                label2 = it.get("label2") or d_label2
                lines.append(
                    f"{label} = {svc._lit(summary.chargers.effective_value)}  "
                    f"{label2} = {svc._lit(summary.clamps.effective_value)}"
                )
            elif key == "pneumatic_in_use":
                lines.append(f"{label} {svc._lit(summary.pneumatic_in_use.effective_value)}")
            else:  # pneumatic_returned
                lines.append(f"{label} {svc._lit(summary.pneumatic_returned.effective_value)}")
        else:  # category
            cid = str(it["category_id"])
            label = it.get("label") or category_names.get(cid) or "-"
            lines.append(f"{label} = {svc._lit(category_counts.get((cid, it['measure'])))} เครื่อง")
    return "\n".join(lines)


async def category_counts(
    db: AsyncSession, layout: list[dict], cutoff_at: datetime
) -> tuple[dict[tuple[str, str], int | None], dict[str, str]]:
    """Counts for the visible category lines (D62): Pool devices only (no demo/loan, not
    returned to owner, not deleted) at the summary cut-off. available = the D36 devices rule (created by the cut-off, available or issued now, not open at the cut-off);
    out = open non-voided dispatches (with or without HN). A missing category counts as None."""
    wanted: dict[str, set[str]] = {}
    for it in layout:
        if it["type"] == "category" and it.get("visible", True):
            wanted.setdefault(str(it["category_id"]), set()).add(it["measure"])
    counts: dict[tuple[str, str], int | None] = {}
    names: dict[str, str] = {}
    if not wanted:
        return counts, names
    cats = (
        await db.execute(select(EquipmentCategory).where(EquipmentCategory.id.in_([uuid.UUID(c) for c in wanted])))
    ).scalars().all()
    names = {str(c.id): c.name for c in cats}
    eq = (
        await db.execute(
            select(Equipment.id, Equipment.category_id, Equipment.status, Equipment.created_at).where(
                Equipment.category_id.in_([c.id for c in cats]),
                Equipment.deleted_at.is_(None),
                Equipment.returned_to_owner_at.is_(None),
                Equipment.equipment_source == EQUIPMENT_SOURCE_POOL,
            )
        )
    ).all()
    open_ids = {t.equipment_id for t in await svc._open_at_cutoff(db, {e.id for e in eq}, cutoff_at)}
    for cid in names:
        mine = [e for e in eq if str(e.category_id) == cid]
        if "available" in wanted[cid]:
            # Same rule as the D36 "พร้อมใช้งาน" BME devices count, at the cut-off.
            counts[(cid, "available")] = sum(
                1
                for e in mine
                if (e.created_at is None or e.created_at <= cutoff_at)
                and e.status in (EquipmentStatus.AVAILABLE_AT_POOL, EquipmentStatus.ISSUED_TO_WARD)
                and e.id not in open_ids
            )
        if "out" in wanted[cid]:
            counts[(cid, "out")] = sum(1 for e in mine if e.id in open_ids)
    return counts, names


# --------------------------------------------------------------------------
# Storage (per user and cut-off), audited
# --------------------------------------------------------------------------


async def get_layout(db: AsyncSession, user_id: uuid.UUID, cutoff: str) -> list[dict] | None:
    row = (
        await db.execute(
            select(StandbyLineLayout).where(StandbyLineLayout.user_id == user_id, StandbyLineLayout.cutoff == cutoff)
        )
    ).scalar_one_or_none()
    return None if row is None else list(row.layout)


async def render_for_user(
    db: AsyncSession, summary: svc.StandbySummary, user_id: uuid.UUID, excluded_keys: set[str]
) -> str:
    """The LINE text for the viewing/exporting user: their saved layout, else the D36 template."""
    layout = await get_layout(db, user_id, summary.cutoff)
    if layout is None:
        return svc.render_text(summary, excluded_keys)
    counts, names = await category_counts(db, layout, summary.cutoff_at)
    return render_layout(summary, layout, excluded_keys, counts, names)


def _audit_state(cutoff: str, layout: list[dict] | None) -> dict:
    # Counts only: free text and labels are never written to the audit log.
    return {"cutoff": cutoff, "items": None if layout is None else len(layout)}


async def _save_once(db: AsyncSession, user_id: uuid.UUID, cutoff: str, layout: list[dict], request: Request | None):
    row = (
        await db.execute(
            select(StandbyLineLayout).where(StandbyLineLayout.user_id == user_id, StandbyLineLayout.cutoff == cutoff)
        )
    ).scalar_one_or_none()
    before = None if row is None else list(row.layout)
    if row is None:
        row = StandbyLineLayout(user_id=user_id, cutoff=cutoff, layout=layout)
        db.add(row)
    else:
        row.layout = layout
    await db.flush()
    await record_audit_event(
        db,
        actor_user_id=user_id,
        action=AUDIT_ACTION_CREATE if before is None else AUDIT_ACTION_UPDATE,
        entity_type=AUDIT_ENTITY_STANDBY_LINE_LAYOUT,
        entity_id=row.id,
        before=_audit_state(cutoff, before) if before is not None else None,
        after=_audit_state(cutoff, layout),
        request=request,
    )
    await db.commit()


async def save_layout(db: AsyncSession, user_id: uuid.UUID, cutoff: str, layout: list[dict], request: Request | None) -> None:
    try:
        await _save_once(db, user_id, cutoff, layout, request)
    except IntegrityError:
        await db.rollback()
        await _save_once(db, user_id, cutoff, layout, request)


async def reset_layout(db: AsyncSession, user_id: uuid.UUID, cutoff: str, request: Request | None) -> bool:
    row = (
        await db.execute(
            select(StandbyLineLayout).where(StandbyLineLayout.user_id == user_id, StandbyLineLayout.cutoff == cutoff)
        )
    ).scalar_one_or_none()
    if row is None:
        return False
    before = list(row.layout)
    entity_id = row.id
    await db.delete(row)
    await db.flush()
    await record_audit_event(
        db,
        actor_user_id=user_id,
        action=AUDIT_ACTION_DELETE,
        entity_type=AUDIT_ENTITY_STANDBY_LINE_LAYOUT,
        entity_id=entity_id,
        before=_audit_state(cutoff, before),
        after=None,
        request=request,
    )
    await db.commit()
    return True
