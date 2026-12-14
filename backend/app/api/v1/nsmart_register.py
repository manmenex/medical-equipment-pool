"""D55 (PM/CAL PR1): read the hospital-wide register synced from N Smart.
Read-only for every signed-in role; writes come only from the connector worker
via ``POST /export/nsmart-devices``."""
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import VIEW_AND_REPORT_ROLES, require_roles
from app.db.session import get_db
from app.schemas.nsmart_register import NsmartDeviceOut, NsmartDevicePage
from app.schemas.nsmart_sync import SyncStatusOut
from app.services import nsmart_register_service, nsmart_sync_service

router = APIRouter(prefix="/nsmart-devices", tags=["nsmart-register"])


@router.get("", response_model=NsmartDevicePage)
async def list_nsmart_devices(
    q: str | None = Query(None, max_length=100),
    linked: bool | None = Query(None, description="true = has a Pool device, false = not in the Pool"),
    missing: bool | None = Query(None, description="true = ไม่พบใน N Smart at the last full sync"),
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    rows, total, last = await nsmart_register_service.list_devices(db, q=q, linked=linked, offset=offset, limit=limit,
                                                                       missing=missing)
    items = [
        NsmartDeviceOut(
            id=d.id, bcm_code=d.bcm_code, item_no=d.item_no, equipment_name=d.equipment_name,
            equipment_type=d.equipment_type, brand=d.brand, model=d.model, serial_number=d.serial_number,
            department=d.department, nsmart_status=d.nsmart_status, synced_at=d.synced_at, missing_since=d.missing_since,
            pool_equipment_id=eq_id,
        )
        for d, eq_id in rows
    ]
    return NsmartDevicePage(items=items, total=total, last_synced_at=last)


status_router = APIRouter(prefix="/nsmart-sync", tags=["nsmart-register"])


@status_router.get("/status", response_model=list[SyncStatusOut])
async def get_sync_status(db: AsyncSession = Depends(get_db), _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES))):
    """Last run of each connector job; ``stale`` when not reported for 3 hours."""
    return await nsmart_sync_service.list_status(db)
