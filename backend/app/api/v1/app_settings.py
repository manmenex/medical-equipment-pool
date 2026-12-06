from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import get_current_user, require_roles
from app.core.audit import AUDIT_ACTION_UPDATE, AUDIT_ENTITY_APP_SETTINGS, record_audit_event
from app.core.exceptions import InvalidInputError
from app.db.session import get_db
from app.models.app_setting import SETTING_CORRECTION_REASONS, SETTING_STANDBY_LINE_EXCLUDED, SETTING_WARD_QUICK_PICKS, AppSetting
from app.models.master_data import Ward
from app.models.user import ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF
from app.schemas.app_settings import (
    DEFAULT_CORRECTION_REASONS,
    QuickPresets,
    QuickPresetsUpdate,
    StandbyLineWards,
    StandbyLineWardsUpdate,
)

router = APIRouter(prefix="/settings", tags=["settings"])


async def _load(db: AsyncSession) -> QuickPresets:
    rows = {r.key: r for r in (await db.execute(select(AppSetting))).scalars()}
    wards = rows.get(SETTING_WARD_QUICK_PICKS)
    reasons = rows.get(SETTING_CORRECTION_REASONS)
    return QuickPresets(
        ward_ids=(wards.value.get("ward_ids", []) if wards else []),
        # A stored (even empty) list wins; only a never-saved setting uses the defaults.
        correction_reasons=(reasons.value.get("reasons", []) if reasons else list(DEFAULT_CORRECTION_REASONS)),
    )


@router.get("/quick-presets", response_model=QuickPresets)
async def get_quick_presets(db: AsyncSession = Depends(get_db), _user=Depends(get_current_user)):
    return await _load(db)


@router.put("/quick-presets", response_model=QuickPresets)
async def put_quick_presets(
    payload: QuickPresetsUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor=Depends(require_roles(ROLE_ADMINISTRATOR)),
):
    before = await _load(db)
    if payload.ward_ids:
        found = set((await db.execute(select(Ward.id).where(Ward.id.in_(payload.ward_ids)))).scalars())
        missing = [str(w) for w in payload.ward_ids if w not in found]
        if missing:
            raise InvalidInputError(f"Unknown ward ids: {', '.join(missing)}")
    now = datetime.now(timezone.utc)
    updates = {
        SETTING_WARD_QUICK_PICKS: None if payload.ward_ids is None else {"ward_ids": [str(w) for w in payload.ward_ids]},
        SETTING_CORRECTION_REASONS: None if payload.correction_reasons is None else {"reasons": payload.correction_reasons},
    }
    for key, value in updates.items():
        if value is None:
            continue
        row = await db.get(AppSetting, key)
        if row is None:
            db.add(AppSetting(key=key, value=value, updated_at=now, updated_by=actor.id))
        else:
            row.value, row.updated_at, row.updated_by = value, now, actor.id
    await db.flush()
    after = await _load(db)
    await record_audit_event(
        db,
        actor_user_id=actor.id,
        action=AUDIT_ACTION_UPDATE,
        entity_type=AUDIT_ENTITY_APP_SETTINGS,
        entity_id=None,
        before=before.model_dump(mode="json"),
        after=after.model_dump(mode="json"),
        request=request,
    )
    await db.commit()
    return after


async def load_standby_line_excluded(db: AsyncSession, cutoff: Literal["night", "day"]) -> list[str]:
    """Ward row keys hidden from the LINE text of one cut-off (D40: Night and Day are separate)."""
    row = await db.get(AppSetting, SETTING_STANDBY_LINE_EXCLUDED[cutoff])
    return list(row.value.get("ward_ids", [])) if row else []


@router.get("/standby-line-wards", response_model=StandbyLineWards)
async def get_standby_line_wards(
    cutoff: Literal["night", "day"],
    db: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    return StandbyLineWards(cutoff=cutoff, excluded_ward_ids=await load_standby_line_excluded(db, cutoff))


# Per-key allow-list: only this setting is writable by pool staff; all other keys stay admin-only.
@router.put("/standby-line-wards", response_model=StandbyLineWards)
async def put_standby_line_wards(
    payload: StandbyLineWardsUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor=Depends(require_roles(ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF)),
):
    cutoff = payload.cutoff
    before = await load_standby_line_excluded(db, cutoff)
    now = datetime.now(timezone.utc)
    value = {"ward_ids": payload.excluded_ward_ids}
    key = SETTING_STANDBY_LINE_EXCLUDED[cutoff]
    row = await db.get(AppSetting, key)
    if row is None:
        db.add(AppSetting(key=key, value=value, updated_at=now, updated_by=actor.id))
    else:
        row.value, row.updated_at, row.updated_by = value, now, actor.id
    await db.flush()
    await record_audit_event(
        db,
        actor_user_id=actor.id,
        action=AUDIT_ACTION_UPDATE,
        entity_type=AUDIT_ENTITY_APP_SETTINGS,
        entity_id=None,
        before={"standby_line_excluded_ward_ids": before, "cutoff": cutoff},
        after={"standby_line_excluded_ward_ids": payload.excluded_ward_ids, "cutoff": cutoff},
        request=request,
    )
    await db.commit()
    return StandbyLineWards(cutoff=cutoff, excluded_ward_ids=payload.excluded_ward_ids)
