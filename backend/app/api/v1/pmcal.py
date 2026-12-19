"""D51/D52 (PM/CAL PR3): read the PM/CAL mirror synced from N Smart.

Read-only for every signed-in role (D57: read_only reads, administrator and
equipment_pool_staff use the module). Writes come only from the connector
worker. Holds no patient data, so no export path can carry HN.
"""
import uuid
from datetime import date

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import EQUIPMENT_POOL_OPERATION_ROLES, VIEW_AND_REPORT_ROLES, require_roles
from app.core.exceptions import InvalidInputError
from app.db.session import get_db
from app.schemas.pmcal import (
    PmcalDayCount,
    PmcalDepartmentCount,
    PmcalJobOut,
    PmcalCurrentReschedule,
    PmcalJobPage,
    PmcalRescheduleIn,
    PmcalRescheduleOut,
    PmcalState,
    PmcalSummary,
)
from app.services import pmcal_reschedule_service, pmcal_service

router = APIRouter(prefix="/pmcal", tags=["pmcal"])


def _filters(
    kind: str | None = Query(None, pattern="^(PM|CAL)$"),
    state: PmcalState | None = Query(None),
    department: str | None = Query(None, max_length=255),
    q: str | None = Query(None, max_length=100),
    year: int | None = Query(None, ge=2000, le=2100),
    plan_from: date | None = Query(None),
    plan_to: date | None = Query(None),
) -> dict:
    if plan_from and plan_to and plan_from > plan_to:
        raise InvalidInputError("'plan_from' must not be after 'plan_to'")
    return {"kind": kind, "state": state, "department": department, "q": q, "year": year,
            "plan_from": plan_from, "plan_to": plan_to}


@router.get("/jobs", response_model=PmcalJobPage)
async def list_pmcal_jobs(
    filters: dict = Depends(_filters),
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    rows, total, last = await pmcal_service.list_jobs(db, offset=offset, limit=limit, **filters)
    resched = await pmcal_reschedule_service.current_for(db, [j.job_key for j, _s, _e in rows])

    def _cur(key):
        r, _n = resched.get(key, (None, 0))
        return PmcalCurrentReschedule(new_date=r.new_date, new_time=r.new_time, reason=r.reason) if r else None

    items = [
        PmcalJobOut(
            id=j.id, kind=j.kind, work_order=j.work_order, item_no=j.item_no, bcm_code=j.bcm_code,
            equipment_name=j.equipment_name, department=j.department, brand=j.brand, model=j.model,
            serial_number=j.serial_number, risk_level=j.risk_level, job_type=j.job_type, vendor=j.vendor,
            team=j.team, frequency_months=j.frequency_months, plan_date=j.plan_date,
            complete_date=j.complete_date, job_status=j.job_status, result=j.result,
            has_attachment=j.has_attachment, pmcal_year=j.pmcal_year, state=state,
            pool_equipment_id=eq_id, synced_at=j.synced_at,
            reschedule=_cur(j.job_key), reschedule_count=resched.get(j.job_key, (None, 0))[1],
        )
        for j, state, eq_id in rows
    ]
    return PmcalJobPage(items=items, total=total, last_synced_at=last)


@router.get("/summary", response_model=PmcalSummary)
async def get_pmcal_summary(
    year: int | None = Query(None, ge=2000, le=2100),
    department: str | None = Query(None, max_length=255),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    return await pmcal_service.summary(db, year=year, department=department)


@router.get("/jobs/export")
async def export_pmcal_jobs(
    filters: dict = Depends(_filters),
    format: str = Query("csv", pattern="^(csv|xlsx)$"),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    if format == "xlsx":
        content = await pmcal_service.export_xlsx(db, **filters)
        return Response(content=content,
                        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": 'attachment; filename="pmcal.xlsx"'})
    content = await pmcal_service.export_csv(db, **filters)
    return Response(content=content, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="pmcal.csv"'})


@router.get("/by-department", response_model=list[PmcalDepartmentCount])
async def pmcal_by_department(
    filters: dict = Depends(_filters),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    return await pmcal_service.by_department(db, **filters)


@router.get("/calendar", response_model=list[PmcalDayCount])
async def pmcal_calendar(
    month: str = Query(..., pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
    filters: dict = Depends(_filters),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    y, m = (int(x) for x in month.split("-"))
    if not 2000 <= y <= 2100:
        raise InvalidInputError("'month' is out of range")
    # The month sets the plan date window; plan_from/plan_to are ignored here.
    return await pmcal_service.calendar(db, date(y, m, 1), **filters)


# D52 PR4: reschedules. This system's own history; nothing is sent to N Smart.
@router.get("/jobs/{job_id}/reschedules", response_model=list[PmcalRescheduleOut])
async def list_reschedules(
    job_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    return await pmcal_reschedule_service.history(db, job_id)


@router.post("/jobs/{job_id}/reschedules", response_model=list[PmcalRescheduleOut], status_code=201)
async def add_reschedule(
    job_id: uuid.UUID,
    body: PmcalRescheduleIn,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    await pmcal_reschedule_service.add(db, job_id, body, user.id)
    return await pmcal_reschedule_service.history(db, job_id)


@router.post("/reschedules/{reschedule_id}/cancel", response_model=list[PmcalRescheduleOut])
async def cancel_reschedule(
    reschedule_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    job_id = await pmcal_reschedule_service.cancel(db, reschedule_id, user.id)
    return await pmcal_reschedule_service.history(db, job_id) if job_id else []
