from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import get_current_user
from app.db.session import get_db
from app.schemas.ui_preferences import UiPreferences

router = APIRouter(prefix="/me", tags=["me"])


@router.get("/preferences", response_model=UiPreferences)
async def get_preferences(user=Depends(get_current_user)):
    return UiPreferences(**(user.ui_preferences or {}))


@router.put("/preferences", response_model=UiPreferences)
async def put_preferences(
    payload: UiPreferences, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    """Replace the caller's own theme; `font` is managed independently.

    A body naming only `font` leaves the theme untouched; a body without
    `font` leaves the saved font untouched; `"font": null` clears it.
    """
    current = dict(user.ui_preferences or {})
    given = payload.model_fields_set
    new = {}
    if "font" in given:
        if payload.font is not None:
            new["font"] = payload.font.model_dump()
    elif current.get("font"):
        new["font"] = current["font"]
    if given - {"font"} or not given:
        new.update(payload.model_dump(exclude_none=True, exclude={"font"}))
    else:
        new.update({k: v for k, v in current.items() if k != "font"})
    user.ui_preferences = new or None
    await db.commit()
    return UiPreferences(**new)
