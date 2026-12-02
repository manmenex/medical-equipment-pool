"""D34: read-only lookup of the keying status reported by the external tool,
per transaction (dispatch and receipt separately). Informational only."""
import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import EQUIPMENT_POOL_OPERATION_ROLES, require_roles
from app.core.exceptions import InvalidInputError
from app.db.session import get_db
from app.schemas.export import KeyingLookup
from app.services import export_service

router = APIRouter(prefix="/keying-status", tags=["keying-status"])
MAX_IDS = 200


@router.get("", response_model=KeyingLookup)
async def lookup(
    transaction_ids: str = Query(..., description="Comma-separated transaction ids (at most 200)"),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    raw = [p.strip() for p in transaction_ids.split(",") if p.strip()]
    if not raw or len(raw) > MAX_IDS:
        raise InvalidInputError(f"transaction_ids must hold 1 to {MAX_IDS} ids")
    try:
        ids = list({uuid.UUID(p) for p in raw})
    except ValueError:
        raise InvalidInputError("transaction_ids must be UUIDs") from None
    return KeyingLookup(items=await export_service.keying_for_transactions(db, ids))
