from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import EQUIPMENT_POOL_OPERATION_ROLES, require_roles
from app.db.session import get_db
from app.services.ward_suggestion_service import suggest_wards

router = APIRouter(tags=["master-data"])


class WardSuggestion(BaseModel):
    ward_id: str
    name: str
    reason: Literal["next", "frequent", "neighbour"]


@router.get("/wards/suggestions", response_model=list[WardSuggestion])
async def ward_suggestions(
    kind: Literal["dispatch", "receipt"],
    db: AsyncSession = Depends(get_db),
    user=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    """Up to 4 suggested wards for the caller, current shift and kind (read-only)."""
    return await suggest_wards(db, user_id=user.id, kind=kind)
