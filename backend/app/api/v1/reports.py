from datetime import date, datetime

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.responses import PlainTextResponse, Response

from app.api.v1.deps import EQUIPMENT_POOL_OPERATION_ROLES, VIEW_AND_REPORT_ROLES, require_roles
from app.api.v1.equipment import _serialize as _serialize_equipment
from app.core.exceptions import ExportTooLargeError, InvalidInputError, PdfRenderTimeoutError, XlsxRenderTimeoutError
from app.core.reporting_time import Shift
from app.crud import equipment as equipment_crud
from app.db.session import get_db
from app.models.equipment import EquipmentStatus
from app.models.transaction import DispatchType, RoutineRound
from app.schemas.common import Page
from app.schemas.equipment import EquipmentOut
from app.schemas.report_export import PrintDocumentOut, ReportIdentity, to_print_document_out
from app.schemas.transaction import ReportTransactionOut
from app.services import (
    defective_history_service,
    defective_report_service,
    nsmart_mismatch_service,
    outstanding_report_service,
    report_export_service,
    report_pdf_service,
    report_query_service,
    report_service,
    report_xlsx_service,
)
from app.utils.parsing import parse_uuid

router = APIRouter(prefix="/reports", tags=["reports"])


def _validate_business_date_range(business_date_from: date | None, business_date_to: date | None) -> None:
    # Roadmap PR17 Slice 2 (docs/archive/design/PR17_OPERATIONAL_REPORTS_PLAN.md
    # §10.1/§10.2): the exact same reversed-range check already used by
    # app/api/v1/transactions.py::list_transactions for business_date_from/
    # business_date_to -- reused verbatim, not reimplemented.
    if business_date_from is not None and business_date_to is not None and business_date_from > business_date_to:
        raise InvalidInputError("'business_date_from' must not be after 'business_date_to'")


# Roadmap PR18B review 4837529462 (PR18B-H1): `get_report_print_data` below
# declares the union of all three PR17 reports' filters (one route family
# per design §6.2), but each report's underlying query function only
# accepts its own subset -- e.g. `equipment_crud.list_for_verify_checklist`
# has no `ward_id` parameter at all. Silently accepting and dropping an
# inapplicable filter would let a caller believe a returned document was
# filtered when the extra parameter was never forwarded to any query. This
# table is each report identity's *exact* accepted filter set, matching the
# parameters `GET /reports/receive`, `GET /reports/issue`, and
# `GET /reports/equipment-verify-checklist` above already accept -- not a
# new, independently invented filter contract.
_PRINT_DATA_APPLICABLE_FILTERS: dict[ReportIdentity, frozenset[str]] = {
    ReportIdentity.RECEIVE_REPORT: frozenset(
        {
            "business_date_from",
            "business_date_to",
            "shift",
            "ward_id",
            "equipment_id",
            "equipment_category_id",
            "bcm_code",
            "operator_id",
        }
    ),
    ReportIdentity.ISSUE_REPORT: frozenset(
        {
            "business_date_from",
            "business_date_to",
            "shift",
            "ward_id",
            "equipment_id",
            "equipment_category_id",
            "bcm_code",
            "operator_id",
            "dispatch_type",
            "routine_round",
        }
    ),
    ReportIdentity.EQUIPMENT_VERIFY_CHECKLIST: frozenset({"equipment_category_id", "status", "department_id"}),
}


def _reject_inapplicable_print_data_filters(report_id: ReportIdentity, **filters: object) -> None:
    applicable = _PRINT_DATA_APPLICABLE_FILTERS[report_id]
    rejected = sorted(name for name, value in filters.items() if value is not None and name not in applicable)
    if rejected:
        raise InvalidInputError(
            f"The following filters are not supported for report_id '{report_id.value}': {', '.join(rejected)}"
        )


class OutstandingRowOut(BaseModel):
    transaction_no: str
    bcm_code: str | None
    equipment_name: str
    category: str | None
    source: str
    source_badge: str | None
    ward: str
    borrowed_at: datetime
    age_days: int
    keyer: str | None
    has_hn: bool


class OutstandingWardOut(BaseModel):
    ward: str
    count: int
    rows: list[OutstandingRowOut]


class OutstandingOut(BaseModel):
    days: int
    total: int
    wards: list[OutstandingWardOut]


@router.get("/outstanding", response_model=OutstandingOut)
async def outstanding_report(
    days: int = Query(default=7, ge=1, le=365),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    """Owner Governance 2026-11-28 (D30): read-only; no due date/overdue flag."""
    groups = await outstanding_report_service.build_report(db, days)
    wards = [
        OutstandingWardOut(ward=g.ward, count=len(g.rows), rows=[OutstandingRowOut(**r.__dict__) for r in g.rows])
        for g in groups
    ]
    return OutstandingOut(days=days, total=sum(w.count for w in wards), wards=wards)


class DefectiveRowOut(BaseModel):
    equipment_id: str
    bcm_code: str | None
    equipment_name: str
    category: str | None
    brand: str | None
    model: str | None
    source_badge: str | None
    transaction_no: str | None
    received_at: datetime | None
    receipt_ward: str | None
    dispatch_ward: str | None
    receiver: str | None
    notes: str | None
    days_since: int | None
    defect_reason: str | None = None
    marked_at: datetime | None = None
    marked_by: str | None = None
    source: str | None = None


class DefectiveOut(BaseModel):
    total: int
    items: list[DefectiveRowOut]


@router.get("/defective", response_model=DefectiveOut)
async def defective_report(
    category_id: str | None = None,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    """Read-only list of devices currently defective, newest receipt first. No HN."""
    rows = await defective_report_service.build_report(
        db, parse_uuid(category_id, "category_id") if category_id else None
    )
    items = [DefectiveRowOut(**{**r.__dict__, "equipment_id": str(r.equipment_id)}) for r in rows]
    return DefectiveOut(total=len(items), items=items)


class DefectiveHistoryRowOut(BaseModel):
    equipment_id: str
    bcm_code: str | None
    equipment_name: str
    category: str | None
    brand: str | None
    model: str | None
    source_badge: str | None
    defect_started_at: datetime | None
    defect_source: str
    defect_reason: str | None
    marked_by: str | None
    transaction_no: str | None
    receipt_ward: str | None
    dispatch_ward: str | None
    ended_at: datetime | None
    end_kind: str
    fix_note: str | None
    ended_by: str | None
    duration_days: int | None
    ongoing: bool


class DefectiveHistoryOut(BaseModel):
    total: int
    items: list[DefectiveHistoryRowOut]


@router.get("/defective/history", response_model=DefectiveHistoryOut)
async def defective_history(
    category_id: str | None = None,
    equipment_id: str | None = None,
    bcm: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = Query(500, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    """Read-only defective episodes (became defective -> usable again / decommissioned /
    still defective), newest first. Built from status history + receipts. No HN."""
    _validate_business_date_range(date_from, date_to)
    total, rows = await defective_history_service.build_history(
        db,
        category_id=parse_uuid(category_id, "category_id") if category_id else None,
        equipment_id=parse_uuid(equipment_id, "equipment_id") if equipment_id else None,
        bcm=bcm,
        date_from=date_from,
        date_to=date_to,
        limit=limit,
    )
    items = [DefectiveHistoryRowOut(**{**r.__dict__, "equipment_id": str(r.equipment_id)}) for r in rows]
    return DefectiveHistoryOut(total=total, items=items)


class NsmartMismatchRowOut(BaseModel):
    bcm_code: str
    kind: str
    nsmart_dept: str | None
    nsmart_order: str | None
    nsmart_borrowed_at: str | None
    equipment_id: str | None
    equipment_name: str | None
    mep_status: str | None
    mep_open_dispatch: bool
    mep_ward: str | None
    maybe_resolved: bool


class NsmartMismatchesOut(BaseModel):
    has_snapshot: bool
    snapshot_at: datetime | None
    received_at: datetime | None
    age_minutes: int | None
    stale: bool
    total: int
    items: list[NsmartMismatchRowOut]


@router.get("/nsmart-mismatches", response_model=NsmartMismatchesOut)
async def nsmart_mismatches_report(
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*EQUIPMENT_POOL_OPERATION_ROLES)),
):
    """D42: read-only latest N Smart vs MEP mismatch snapshot reported by the external
    tool, joined to the current state. Display only; no HN; changes nothing."""
    rep = await nsmart_mismatch_service.build_report(db)
    items = [
        NsmartMismatchRowOut(**{**r.__dict__, "equipment_id": str(r.equipment_id) if r.equipment_id else None})
        for r in rep.items
    ]
    return NsmartMismatchesOut(
        has_snapshot=rep.has_snapshot, snapshot_at=rep.snapshot_at, received_at=rep.received_at,
        age_minutes=rep.age_minutes, stale=rep.stale, total=len(items), items=items,
    )


@router.get("/outstanding/line-text", response_class=PlainTextResponse)
async def outstanding_line_text(
    days: int = Query(default=7, ge=1, le=365),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    groups = await outstanding_report_service.build_report(db, days)
    return PlainTextResponse(outstanding_report_service.render_line_text(groups, days))


@router.get("/export")
async def export_report(
    format: str = Query(default="xlsx", pattern="^(xlsx|csv)$"),
    date_from: date | None = None,
    date_to: date | None = None,
    category_id: str | None = None,
    db: AsyncSession = Depends(get_db),
    # Roadmap PR10: this export surface already existed for admin, viewer,
    # and biomedical_engineer pre-PR10 -- preserved at the same breadth for
    # all three new roles, not narrowed and not newly added.
    _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    if date_from is not None and date_to is not None and date_from > date_to:
        raise InvalidInputError("'date_from' must not be after 'date_to'")
    filters = {"date_from": date_from, "date_to": date_to, "category_id": parse_uuid(category_id, "category_id")}
    if format == "csv":
        content = await report_service.export_csv(db, **filters)
        media_type = "text/csv"
        filename = "borrow_report.csv"
    else:
        content = await report_service.export_xlsx(db, **filters)
        media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        filename = "borrow_report.xlsx"

    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/receive", response_model=Page[ReportTransactionOut])
async def get_receive_report(
    business_date_from: date | None = None,
    business_date_to: date | None = None,
    shift: Shift | None = None,
    ward_id: str | None = None,
    equipment_id: str | None = None,
    equipment_category_id: str | None = None,
    bcm_code: str | None = None,
    operator_id: str | None = None,
    limit: int = Query(default=25, ge=1, le=200),
    cursor: str | None = None,
    db: AsyncSession = Depends(get_db),
    # Roadmap PR17 Slice 2 (§10.1/§14): VIEW_AND_REPORT_ROLES, matching the
    # existing /reports/export precedent above -- not the looser
    # get_current_user-only gate GET /transactions itself uses, since this
    # is a named report surface.
    _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    """Roadmap PR17 §7.1/§8/§10.1: `event` is pinned to `"receipt"` and
    `require_receipt=True` is always set internally by
    `report_query_service.search_receive_report` -- neither is a
    client-settable parameter here, enforcing the canonical "OPEN
    transactions never appear" rule unconditionally."""
    _validate_business_date_range(business_date_from, business_date_to)
    rows, next_cursor, total = await report_query_service.search_receive_report(
        db,
        business_date_from=business_date_from,
        business_date_to=business_date_to,
        shift=shift,
        ward_id=parse_uuid(ward_id, "ward_id"),
        equipment_id=parse_uuid(equipment_id, "equipment_id"),
        equipment_category_id=parse_uuid(equipment_category_id, "equipment_category_id"),
        bcm_code=bcm_code,
        operator_id=parse_uuid(operator_id, "operator_id"),
        limit=limit,
        cursor=cursor,
    )
    return Page(items=rows, next_cursor=next_cursor, total=total)


@router.get("/issue", response_model=Page[ReportTransactionOut])
async def get_issue_report(
    business_date_from: date | None = None,
    business_date_to: date | None = None,
    shift: Shift | None = None,
    ward_id: str | None = None,
    equipment_id: str | None = None,
    equipment_category_id: str | None = None,
    bcm_code: str | None = None,
    operator_id: str | None = None,
    dispatch_type: DispatchType | None = None,
    routine_round: RoutineRound | None = None,
    limit: int = Query(default=25, ge=1, le=200),
    cursor: str | None = None,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    """Roadmap PR17 §7.2/§8/§10.2: `event` is pinned to `"dispatch"`. Both
    OPEN and CLOSED transactions are eligible -- dispatch is a fact about
    the past regardless of whether the item has since been received."""
    _validate_business_date_range(business_date_from, business_date_to)
    rows, next_cursor, total = await report_query_service.search_issue_report(
        db,
        business_date_from=business_date_from,
        business_date_to=business_date_to,
        shift=shift,
        ward_id=parse_uuid(ward_id, "ward_id"),
        equipment_id=parse_uuid(equipment_id, "equipment_id"),
        equipment_category_id=parse_uuid(equipment_category_id, "equipment_category_id"),
        bcm_code=bcm_code,
        operator_id=parse_uuid(operator_id, "operator_id"),
        dispatch_type=dispatch_type,
        routine_round=routine_round,
        limit=limit,
        cursor=cursor,
    )
    return Page(items=rows, next_cursor=next_cursor, total=total)


@router.get("/equipment-verify-checklist", response_model=Page[EquipmentOut])
async def get_equipment_verify_checklist(
    equipment_category_id: str | None = None,
    status: EquipmentStatus | None = None,
    department_id: str | None = None,
    limit: int = Query(default=25, ge=1, le=200),
    cursor: str | None = None,
    db: AsyncSession = Depends(get_db),
    # Roadmap PR17 Slice 4 (§10.3/§14): same VIEW_AND_REPORT_ROLES gate as
    # the other two report endpoints above.
    _user=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    """Roadmap PR17 §6.3/§7.3(A)/§8/§10.3 (Owner Decision #1 resolved to
    interpretation A): a read-only, current-state listing of the pool's own
    equipment master records and their status -- not a transaction/event
    report, and not date/shift filterable the way Receive/Issue are (§7.3(A)).
    `ward_id` is deliberately not a filter here: `Equipment` has no direct
    Ward relationship, only `department_owner_id` (§10.3's corrected query
    param set). Response rows are `EquipmentOut` -- the exact same shape
    `GET /equipment` already returns, no new fields invented (§8/§10.3).
    """
    rows, next_cursor, total = await equipment_crud.list_for_verify_checklist(
        db,
        category_id=parse_uuid(equipment_category_id, "equipment_category_id"),
        status=status,
        department_id=parse_uuid(department_id, "department_id"),
        limit=limit,
        cursor=cursor,
    )
    items = [EquipmentOut.model_validate(_serialize_equipment(e)) for e in rows]
    return Page(items=items, next_cursor=next_cursor, total=total)


# Roadmap PR18D: shared by GET /{report_id}/print-data (PR18B) and
# GET /{report_id}/pdf (PR18D) so both output adapters dispatch to the exact
# same three dataset builders through one call site -- neither route
# re-derives report/eligibility/filter logic, and a future output format
# (PR18E Excel) has one obvious place to reuse this same dispatch, not a
# third copy of it.
async def _build_export_document_for_request(
    db: AsyncSession,
    report_id: ReportIdentity,
    *,
    business_date_from: date | None,
    business_date_to: date | None,
    shift: Shift | None,
    ward_id: str | None,
    equipment_id: str | None,
    equipment_category_id: str | None,
    bcm_code: str | None,
    operator_id: str | None,
    dispatch_type: DispatchType | None,
    routine_round: RoutineRound | None,
    status: EquipmentStatus | None,
    department_id: str | None,
    generated_by,
):
    _reject_inapplicable_print_data_filters(
        report_id,
        business_date_from=business_date_from,
        business_date_to=business_date_to,
        shift=shift,
        ward_id=ward_id,
        equipment_id=equipment_id,
        equipment_category_id=equipment_category_id,
        bcm_code=bcm_code,
        operator_id=operator_id,
        dispatch_type=dispatch_type,
        routine_round=routine_round,
        status=status,
        department_id=department_id,
    )
    if report_id in (ReportIdentity.RECEIVE_REPORT, ReportIdentity.ISSUE_REPORT):
        _validate_business_date_range(business_date_from, business_date_to)

    if report_id == ReportIdentity.RECEIVE_REPORT:
        return await report_export_service.build_receive_report_document(
            db,
            business_date_from=business_date_from,
            business_date_to=business_date_to,
            shift=shift,
            ward_id=parse_uuid(ward_id, "ward_id"),
            equipment_id=parse_uuid(equipment_id, "equipment_id"),
            equipment_category_id=parse_uuid(equipment_category_id, "equipment_category_id"),
            bcm_code=bcm_code,
            operator_id=parse_uuid(operator_id, "operator_id"),
            generated_by=generated_by,
        )
    if report_id == ReportIdentity.ISSUE_REPORT:
        return await report_export_service.build_issue_report_document(
            db,
            business_date_from=business_date_from,
            business_date_to=business_date_to,
            shift=shift,
            ward_id=parse_uuid(ward_id, "ward_id"),
            equipment_id=parse_uuid(equipment_id, "equipment_id"),
            equipment_category_id=parse_uuid(equipment_category_id, "equipment_category_id"),
            bcm_code=bcm_code,
            operator_id=parse_uuid(operator_id, "operator_id"),
            dispatch_type=dispatch_type,
            routine_round=routine_round,
            generated_by=generated_by,
        )
    return await report_export_service.build_equipment_verify_checklist_document(
        db,
        equipment_category_id=parse_uuid(equipment_category_id, "equipment_category_id"),
        status=status,
        department_id=parse_uuid(department_id, "department_id"),
        generated_by=generated_by,
    )


@router.get("/{report_id}/print-data", response_model=PrintDocumentOut)
async def get_report_print_data(
    report_id: ReportIdentity,
    business_date_from: date | None = None,
    business_date_to: date | None = None,
    shift: Shift | None = None,
    ward_id: str | None = None,
    equipment_id: str | None = None,
    equipment_category_id: str | None = None,
    bcm_code: str | None = None,
    operator_id: str | None = None,
    dispatch_type: DispatchType | None = None,
    routine_round: RoutineRound | None = None,
    status: EquipmentStatus | None = None,
    department_id: str | None = None,
    db: AsyncSession = Depends(get_db),
    # Roadmap PR18B (docs/archive/design/PR18_PRINTING_EXPORT_PLAN.md §6.2/§12):
    # identical report-view authorization to every existing report endpoint
    # above -- export/print introduces no new permission. `require_roles`
    # returns the authenticated `User`, captured here as `generated_by` for
    # the response's generation-metadata (design §7.2/§13).
    generated_by=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    """Roadmap PR18B (design §5/§6/§22 "PR18B -- Shared backend dataset and
    document model"): the print-data adapter -- one typed route family
    dispatching to the three named dataset builders in
    `app.services.report_export_service`, per the approved design's §6.2
    recommendation. Returns the *complete* filtered result set (Owner
    Decision #1, resolved to interpretation A: all rows matching the active
    filters, bounded by `report_export_service.MAX_EXPORT_ROWS`), never a
    cursor page -- this route deliberately declares no `cursor` parameter
    and never follows one.

    Browser Print, not PDF or Excel, is this route's only consumer -- PDF
    (Roadmap PR18D, `GET /{report_id}/pdf` below) and Excel (PR18E) are
    separate output routes built on the same shared dataset builders.
    """
    timing = report_export_service.ExportTiming()
    try:
        document = await _build_export_document_for_request(
            db,
            report_id,
            business_date_from=business_date_from,
            business_date_to=business_date_to,
            shift=shift,
            ward_id=ward_id,
            equipment_id=equipment_id,
            equipment_category_id=equipment_category_id,
            bcm_code=bcm_code,
            operator_id=operator_id,
            dispatch_type=dispatch_type,
            routine_round=routine_round,
            status=status,
            department_id=department_id,
            generated_by=generated_by,
        )
    except ExportTooLargeError:
        report_export_service.log_export_attempt(
            report_identity=report_id,
            output_format="print-data",
            actor_user_id=generated_by.id,
            outcome="row_limit_exceeded",
            row_count=None,
            duration_ms=timing.elapsed_ms(),
        )
        raise

    report_export_service.log_export_attempt(
        report_identity=report_id,
        output_format="print-data",
        actor_user_id=generated_by.id,
        outcome="success",
        row_count=document.metadata.row_count,
        duration_ms=timing.elapsed_ms(),
    )
    return to_print_document_out(document)


@router.get("/{report_id}/pdf")
async def get_report_pdf(
    report_id: ReportIdentity,
    business_date_from: date | None = None,
    business_date_to: date | None = None,
    shift: Shift | None = None,
    ward_id: str | None = None,
    equipment_id: str | None = None,
    equipment_category_id: str | None = None,
    bcm_code: str | None = None,
    operator_id: str | None = None,
    dispatch_type: DispatchType | None = None,
    routine_round: RoutineRound | None = None,
    status: EquipmentStatus | None = None,
    department_id: str | None = None,
    db: AsyncSession = Depends(get_db),
    # Roadmap PR18D (docs/archive/design/PR18_PRINTING_EXPORT_PLAN.md §10/§12): same
    # report-view authorization as print-data/every other report endpoint --
    # PDF export introduces no new permission.
    generated_by=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    """Roadmap PR18D: server-rendered PDF for one of the three PR18
    reports. Same filter contract, same complete-filtered-result-set
    semantics (Owner Decision #1), and same
    `report_export_service.MAX_EXPORT_ROWS` bound as
    `GET /{report_id}/print-data` above -- built from an identically
    constructed `ExportDocument` via `_build_export_document_for_request`,
    never a second query/report engine. Rendering
    (`app.services.report_pdf_service.render_pdf_bounded`) is CPU-bound and
    runs in a worker thread, bounded by an explicit timeout and a
    concurrency limit (design §18) -- see that function's docstring.
    """
    timing = report_export_service.ExportTiming()
    try:
        document = await _build_export_document_for_request(
            db,
            report_id,
            business_date_from=business_date_from,
            business_date_to=business_date_to,
            shift=shift,
            ward_id=ward_id,
            equipment_id=equipment_id,
            equipment_category_id=equipment_category_id,
            bcm_code=bcm_code,
            operator_id=operator_id,
            dispatch_type=dispatch_type,
            routine_round=routine_round,
            status=status,
            department_id=department_id,
            generated_by=generated_by,
        )
    except ExportTooLargeError:
        report_export_service.log_export_attempt(
            report_identity=report_id,
            output_format="pdf",
            actor_user_id=generated_by.id,
            outcome="row_limit_exceeded",
            row_count=None,
            duration_ms=timing.elapsed_ms(),
        )
        raise

    # Roadmap PR18D review 4838921407 (H3): a renderer failure -- a timeout
    # (PdfRenderTimeoutError) or any other unexpected WeasyPrint error --
    # must produce its own distinguishable operational export-attempt event,
    # exactly like the row-limit and success paths above/below, reusing the
    # same `log_export_attempt` call site rather than a second event system.
    try:
        pdf_bytes = await report_pdf_service.render_pdf_bounded(document)
    except PdfRenderTimeoutError:
        report_export_service.log_export_attempt(
            report_identity=report_id,
            output_format="pdf",
            actor_user_id=generated_by.id,
            outcome="render_timeout",
            row_count=document.metadata.row_count,
            duration_ms=timing.elapsed_ms(),
        )
        raise
    except Exception:
        report_export_service.log_export_attempt(
            report_identity=report_id,
            output_format="pdf",
            actor_user_id=generated_by.id,
            outcome="render_error",
            row_count=document.metadata.row_count,
            duration_ms=timing.elapsed_ms(),
        )
        raise

    report_export_service.log_export_attempt(
        report_identity=report_id,
        output_format="pdf",
        actor_user_id=generated_by.id,
        outcome="success",
        row_count=document.metadata.row_count,
        duration_ms=timing.elapsed_ms(),
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{document.metadata.filename_stem}.pdf"'},
    )


@router.get("/{report_id}/xlsx")
async def get_report_xlsx(
    report_id: ReportIdentity,
    business_date_from: date | None = None,
    business_date_to: date | None = None,
    shift: Shift | None = None,
    ward_id: str | None = None,
    equipment_id: str | None = None,
    equipment_category_id: str | None = None,
    bcm_code: str | None = None,
    operator_id: str | None = None,
    dispatch_type: DispatchType | None = None,
    routine_round: RoutineRound | None = None,
    status: EquipmentStatus | None = None,
    department_id: str | None = None,
    db: AsyncSession = Depends(get_db),
    # Roadmap PR18E (docs/archive/design/PR18_PRINTING_EXPORT_PLAN.md §11/§12): same
    # report-view authorization as print-data/pdf/every other report
    # endpoint -- Excel export introduces no new permission.
    generated_by=Depends(require_roles(*VIEW_AND_REPORT_ROLES)),
):
    """Roadmap PR18E: server-generated `.xlsx` workbook for one of the three
    PR18 reports. Same filter contract, same complete-filtered-result-set
    semantics (Owner Decision #1), and same
    `report_export_service.MAX_EXPORT_ROWS` bound as
    `GET /{report_id}/print-data` and `GET /{report_id}/pdf` above -- built
    from an identically constructed `ExportDocument` via
    `_build_export_document_for_request`, never a second query/report
    engine. Workbook generation
    (`app.services.report_xlsx_service.build_workbook_bounded`) is bounded
    by design §18's time/concurrency limits -- review round 1 (H2) --
    reusing the exact same admission-control model
    `report_pdf_service.render_pdf_bounded` already implements for PDF; see
    that function's docstring for the full protection model.
    """
    timing = report_export_service.ExportTiming()
    try:
        document = await _build_export_document_for_request(
            db,
            report_id,
            business_date_from=business_date_from,
            business_date_to=business_date_to,
            shift=shift,
            ward_id=ward_id,
            equipment_id=equipment_id,
            equipment_category_id=equipment_category_id,
            bcm_code=bcm_code,
            operator_id=operator_id,
            dispatch_type=dispatch_type,
            routine_round=routine_round,
            status=status,
            department_id=department_id,
            generated_by=generated_by,
        )
    except ExportTooLargeError:
        report_export_service.log_export_attempt(
            report_identity=report_id,
            output_format="xlsx",
            actor_user_id=generated_by.id,
            outcome="row_limit_exceeded",
            row_count=None,
            duration_ms=timing.elapsed_ms(),
        )
        raise

    # Roadmap PR18E review round 1 (H2), mirroring PR18D's H3 review fix
    # (4838921407): a timeout or any other unexpected generation failure
    # must produce its own distinguishable operational export-attempt
    # event, exactly like the row-limit and success paths above/below,
    # reusing the same `log_export_attempt` call site rather than a second
    # event system.
    try:
        xlsx_bytes = await report_xlsx_service.build_workbook_bounded(document)
    except XlsxRenderTimeoutError:
        report_export_service.log_export_attempt(
            report_identity=report_id,
            output_format="xlsx",
            actor_user_id=generated_by.id,
            outcome="render_timeout",
            row_count=document.metadata.row_count,
            duration_ms=timing.elapsed_ms(),
        )
        raise
    except Exception:
        report_export_service.log_export_attempt(
            report_identity=report_id,
            output_format="xlsx",
            actor_user_id=generated_by.id,
            outcome="render_error",
            row_count=document.metadata.row_count,
            duration_ms=timing.elapsed_ms(),
        )
        raise

    report_export_service.log_export_attempt(
        report_identity=report_id,
        output_format="xlsx",
        actor_user_id=generated_by.id,
        outcome="success",
        row_count=document.metadata.row_count,
        duration_ms=timing.elapsed_ms(),
    )
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{document.metadata.filename_stem}.xlsx"'},
    )
