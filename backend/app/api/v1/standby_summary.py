"""Roadmap PR34 (Owner Governance 2026-11-26 D16): standby summary API.

Equipment Pool staff + Administrator for everything except the category
mapping (Administrator only). No patient data: the summary only distinguishes
has-HN from no-HN inside the counts.
"""
import uuid
from datetime import date, datetime
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.responses import PlainTextResponse

from app.api.v1.deps import ADMINISTRATOR_ONLY_ROLES, EQUIPMENT_POOL_OPERATION_ROLES, require_roles
from app.core.exceptions import InvalidInputError
from app.db.session import get_db
from app.api.v1.app_settings import load_standby_line_excluded
from app.services import standby_line_layout_service as layout_svc
from app.services import standby_summary_service as svc

router = APIRouter(prefix="/standby-summary", tags=["standby-summary"])

Cutoff = Literal["night", "day"]
Role = Literal["infusion", "pneumatic"]


class FieldOut(BaseModel):
    key: str
    label: str
    system_value: int | None
    override_value: int | None
    effective_value: int | None
    mode: str | None = None
    treatment: str | None = None
    ward_id: uuid.UUID | None = None


class BaselineOut(BaseModel):
    chargers: int | None
    clamps: int | None
    set_at: datetime | None


class InfusionOut(BaseModel):
    categories: list[str]
    wards: list[FieldOut]
    bme_devices: FieldOut
    chargers: FieldOut
    clamps: FieldOut
    ready: FieldOut
    baseline: BaselineOut


class PneumaticOut(BaseModel):
    categories: list[str]
    in_use: FieldOut
    returned: FieldOut


class LoanOut(BaseModel):
    type: str
    value: int | None
    from_nsmart: bool


class NsmartOut(BaseModel):
    # D35: snapshot time when N Smart's counts are in use, else None (own counts).
    used: bool
    reported_at: datetime | None
    stale_reported_at: datetime | None
    source_text: str


class SummaryOut(BaseModel):
    date: date
    cutoff: Cutoff
    cutoff_at: datetime
    business_day_start: datetime
    infusion: InfusionOut
    pneumatic: PneumaticOut
    loans: list[LoanOut]
    nsmart: NsmartOut
    approximations: list[str]


def _field(f: svc.FieldValue) -> FieldOut:
    return FieldOut(
        key=f.key,
        label=f.label,
        system_value=f.system_value,
        override_value=f.override_value,
        effective_value=f.effective_value,
        mode=f.mode,
        treatment=f.treatment,
        ward_id=f.ward_id,
    )


def _out(s: svc.StandbySummary) -> SummaryOut:
    return SummaryOut(
        date=s.summary_date,
        cutoff=s.cutoff,  # type: ignore[arg-type]
        cutoff_at=s.cutoff_at,
        business_day_start=s.business_day_start,
        infusion=InfusionOut(
            categories=s.infusion_categories,
            wards=[_field(w) for w in s.wards],
            bme_devices=_field(s.bme_devices),
            chargers=_field(s.chargers),
            clamps=_field(s.clamps),
            ready=_field(s.ready),
            baseline=BaselineOut(chargers=s.baseline.chargers, clamps=s.baseline.clamps, set_at=s.baseline.set_at),
        ),
        pneumatic=PneumaticOut(
            categories=s.pneumatic_categories,
            in_use=_field(s.pneumatic_in_use),
            returned=_field(s.pneumatic_returned),
        ),
        loans=[LoanOut(type=ln.type, value=ln.value, from_nsmart=ln.from_nsmart) for ln in s.loans],
        nsmart=NsmartOut(
            used=s.nsmart_reported_at is not None,
            reported_at=s.nsmart_reported_at,
            stale_reported_at=s.nsmart_stale_at,
            source_text=svc.nsmart_source_text(s),
        ),
        approximations=svc.APPROXIMATIONS,
    )


@router.get("", response_model=SummaryOut)
async def get_standby_summary(
    summary_date: date = Query(alias="date"),
    cutoff: Cutoff = "night",
    db: AsyncSession = Depends(get_db),
    user=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    """Night = 08:00 on the date, Day = 20:00 on the date (Asia/Bangkok). D43: edited
    values are the calling user's own saved ones for the shift."""
    return _out(await svc.build_summary(db, summary_date, cutoff, user_id=user.id))


@router.get("/text", response_class=PlainTextResponse)
async def get_standby_summary_text(
    summary_date: date = Query(alias="date"),
    cutoff: Cutoff = "night",
    db: AsyncSession = Depends(get_db),
    user=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    """The Owner's LINE-style message built from the calling user's effective values."""
    summary = await svc.build_summary(db, summary_date, cutoff, user_id=user.id)
    # Per-cut-off setting (D40): ward rows hidden from this cut-off's LINE text only (never the Excel).
    excluded = set(await load_standby_line_excluded(db, cutoff))
    # D62: the calling user's own layout for this cut-off, else the D36 template.
    return PlainTextResponse(await layout_svc.render_for_user(db, summary, user.id, excluded))


class OverrideIn(BaseModel):
    date: date
    cutoff: Cutoff
    field_key: str = Field(min_length=1, max_length=120)
    # null removes the edit (the system value applies again).
    value: int | None = Field(default=None, ge=0, le=svc.MAX_OVERRIDE_VALUE)

    model_config = {"extra": "forbid"}


@router.put("/overrides", response_model=SummaryOut)
async def put_override(
    payload: OverrideIn,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    await svc.set_override(
        db,
        cutoff=payload.cutoff,
        field_key=payload.field_key,
        value=payload.value,
        actor_user_id=actor.id,
        request=request,
    )
    return _out(await svc.build_summary(db, payload.date, payload.cutoff, user_id=actor.id))


class BaselineIn(BaseModel):
    category_role: Role = "infusion"
    chargers: int = Field(ge=0, le=svc.MAX_OVERRIDE_VALUE)
    clamps: int = Field(ge=0, le=svc.MAX_OVERRIDE_VALUE)

    model_config = {"extra": "forbid"}


@router.put("/baseline", response_model=BaselineOut)
async def put_baseline(
    payload: BaselineIn,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    """Charger/clamp stock at the pool as of now; the system moves it from here."""
    cfg = await svc.set_baseline(
        db,
        category_role=payload.category_role,
        chargers=payload.chargers,
        clamps=payload.clamps,
        actor_user_id=actor.id,
        request=request,
    )
    return BaselineOut(chargers=cfg.chargers, clamps=cfg.clamps, set_at=cfg.baseline_set_at)


class CategoryIn(BaseModel):
    category_role: Role
    # null = default name match (/infusion/i, /pneumatic/i).
    category_id: uuid.UUID | None = None

    model_config = {"extra": "forbid"}


class CategoryOutResp(BaseModel):
    category_role: Role
    category_id: uuid.UUID | None


@router.put("/categories", response_model=CategoryOutResp)
async def put_category(
    payload: CategoryIn,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor=Depends(require_roles(*ADMINISTRATOR_ONLY_ROLES)),
):
    """Administrator: which equipment category is "Infusion pump" / "Pneumatic pump"."""
    cfg = await svc.set_category(
        db,
        category_role=payload.category_role,
        category_id=payload.category_id,
        actor_user_id=actor.id,
        request=request,
    )
    return CategoryOutResp(category_role=cfg.category_role, category_id=cfg.category_id)  # type: ignore[arg-type]


# ---- D62: the calling user's own LINE layout (per cut-off) ----


class LayoutIn(BaseModel):
    cutoff: Cutoff
    layout: list[dict] = Field(max_length=layout_svc.MAX_ITEMS)

    model_config = {"extra": "forbid"}


class LayoutOut(BaseModel):
    cutoff: Cutoff
    is_default: bool
    layout: list[dict]


def _layout_out(cutoff: str, saved: list[dict] | None) -> LayoutOut:
    items = layout_svc.default_layout(cutoff) if saved is None else saved
    out = []
    for it in items:
        d = dict(it)
        d["default_label"] = layout_svc.default_label(cutoff, it)
        out.append(d)
    return LayoutOut(cutoff=cutoff, is_default=saved is None, layout=out)  # type: ignore[arg-type]


@router.get("/layout", response_model=LayoutOut)
async def get_layout(
    cutoff: Cutoff = "night",
    db: AsyncSession = Depends(get_db),
    user=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    return _layout_out(cutoff, await layout_svc.get_layout(db, user.id, cutoff))


@router.put("/layout", response_model=LayoutOut)
async def put_layout(
    payload: LayoutIn,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    try:
        clean = layout_svc.validate_layout(payload.layout)
    except ValidationError as exc:
        raise InvalidInputError("Invalid LINE layout: " + "; ".join(sorted({str(e["type"]) for e in exc.errors()}))) from exc
    await layout_svc.save_layout(db, actor.id, payload.cutoff, clean, request)
    return _layout_out(payload.cutoff, clean)


@router.delete("/layout", response_model=LayoutOut)
async def delete_layout(
    request: Request,
    cutoff: Cutoff = "night",
    db: AsyncSession = Depends(get_db),
    actor=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    """Reset to the D36 default (คืนค่าเริ่มต้น)."""
    await layout_svc.reset_layout(db, actor.id, cutoff, request)
    return _layout_out(cutoff, None)


class LayoutPreviewIn(BaseModel):
    date: date
    cutoff: Cutoff
    layout: list[dict] = Field(max_length=layout_svc.MAX_ITEMS)

    model_config = {"extra": "forbid"}


@router.post("/layout/preview", response_class=PlainTextResponse)
async def preview_layout(
    payload: LayoutPreviewIn,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    """Render an unsaved layout (editor live preview). Nothing is stored."""
    try:
        clean = layout_svc.validate_layout(payload.layout)
    except ValidationError as exc:
        raise InvalidInputError("Invalid LINE layout") from exc
    summary = await svc.build_summary(db, payload.date, payload.cutoff, user_id=user.id)
    excluded = set(await load_standby_line_excluded(db, payload.cutoff))
    counts, names = await layout_svc.category_counts(db, clean, summary.cutoff_at)
    return PlainTextResponse(layout_svc.render_layout(summary, clean, excluded, counts, names))
