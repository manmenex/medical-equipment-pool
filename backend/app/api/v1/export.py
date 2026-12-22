"""Roadmap PR25B -- read-only export API for an external consumer
(Nsmart Realtime). Authenticated by a dedicated machine key in ``X-API-Key``;
a human bearer token is not accepted here, and a machine key is not accepted
anywhere else. This system never calls the consumer."""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import AUDIT_ACTION_EXPORT_HN_READ, record_audit_event
from app.core.export_hn import HN_STATE_KEY
from app.core.exceptions import ExportCursorAheadError
from app.db.session import get_db
from app.schemas.export import ExportCursorOut, ExportEventsPage, KeyingStatusBatch, KeyingStatusResult, NsmartMismatchBatch, NsmartMismatchResult, NsmartLoanStatusBatch, NsmartLoanStatusResult, TypeCountsBatch, TypeCountsResult, NsmartDeviceBatch, NsmartDeviceResult, NsmartFullSyncComplete, NsmartFullSyncResult
from app.schemas.nsmart_sync import FormOptionsIn, PmcalFullSyncComplete, PmcalFullSyncResult, PmcalJobBatch, SyncStatusIn, UpsertCounts
from app.services import export_service, nsmart_loan_status_service, nsmart_mismatch_service, nsmart_register_service, nsmart_sync_service

router = APIRouter(prefix="/export", tags=["export"])


async def require_export_key(
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    db: AsyncSession = Depends(get_db),
):
    # One message for missing / unknown / revoked: no oracle for key guessing.
    row = await export_service.authenticate_key(db, x_api_key) if x_api_key else None
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
            headers={"WWW-Authenticate": "ApiKey"},
        )
    return row


@router.get("/events", response_model=ExportEventsPage, response_model_exclude_unset=True)
async def list_events(
    after: int = Query(0, ge=0, description="seq of the last event already processed; 0 = from the beginning"),
    limit: int = Query(export_service.DEFAULT_PAGE_SIZE, ge=1, le=export_service.MAX_PAGE_SIZE),
    request: Request = None,
    db: AsyncSession = Depends(get_db),
    key=Depends(require_export_key),
):
    # Head is read before the page; events only ever append, so a cursor that
    # is <= head here is valid regardless of commits that land in between.
    if after > 0 and after > await export_service.head_seq(db):
        raise ExportCursorAheadError(
            "The cursor is newer than any event in this database. The database may have been restored "
            "from a backup; re-seed the consumer from GET /export/cursor."
        )
    # D29: HN only for an hn-scoped key AND the dedicated listener from an
    # allowed peer (the middleware sets the marker; the normal port never does).
    on_hn_listener = bool(request.scope.get("state", {}).get(HN_STATE_KEY))
    hn_allowed = bool(key.scope_hn and on_hn_listener)
    page = await export_service.query_events(db, after=after, limit=limit, hn_allowed=hn_allowed)
    if page.hn_count:
        # One count-only audit entry per response containing HN (never values).
        await record_audit_event(
            db,
            actor_user_id=None,
            action=AUDIT_ACTION_EXPORT_HN_READ,
            entity_type="export_api_key",
            entity_id=key.id,
            after={"key_id": str(key.id), "value_count": page.hn_count},
            request=request,
        )
        await db.commit()
    return ExportEventsPage(events=page.events, next_cursor=page.next_cursor, has_more=page.has_more)


@router.get("/cursor", response_model=ExportCursorOut)
async def get_cursor(
    at: datetime | None = Query(None, description="Return the cursor from which events at/after this instant follow"),
    db: AsyncSession = Depends(get_db),
    _key=Depends(require_export_key),
):
    """Starting point for a new consumer: no ``at`` means "from now" (only
    events recorded after this call); with ``at``, events from that instant."""
    if at is None:
        return ExportCursorOut(cursor=await export_service.head_seq(db))
    if at.tzinfo is None:
        at = at.replace(tzinfo=timezone.utc)
    # A consumer may send local time (e.g. +07:00); the UTCDateTime column
    # rejects non-UTC aware values at bind time, so normalise here.
    at = at.astimezone(timezone.utc)
    return ExportCursorOut(cursor=await export_service.cursor_for_time(db, at))


@router.post("/keying-status", response_model=KeyingStatusResult)
async def post_keying_status(
    payload: KeyingStatusBatch,
    db: AsyncSession = Depends(get_db),
    key=Depends(require_export_key),
):
    """D34: the external keying tool reports which events it has keyed. Needs
    the ``keying_report`` key scope. Informational only; never calls N Smart."""
    if not key.scope_keying_report:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")
    accepted, rejected = await export_service.record_keying_reports(db, key, payload.reports)
    await db.commit()
    return KeyingStatusResult(accepted=accepted, rejected=rejected)


@router.post("/type-counts", response_model=TypeCountsResult)
async def post_type_counts(
    payload: TypeCountsBatch,
    db: AsyncSession = Depends(get_db),
    key=Depends(require_export_key),
):
    """D35: the external tool reports N Smart's per-type loan counts; replaces the
    stored snapshot. Needs the ``keying_report`` key scope. Never calls N Smart."""
    if not key.scope_keying_report:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")
    accepted = await export_service.replace_type_counts(db, key, payload.counts, payload.reported_at)
    await db.commit()
    return TypeCountsResult(accepted=accepted)


@router.post("/nsmart-mismatches", response_model=NsmartMismatchResult)
async def post_nsmart_mismatches(
    payload: NsmartMismatchBatch,
    db: AsyncSession = Depends(get_db),
    key=Depends(require_export_key),
):
    """D42: the external tool reports N Smart vs MEP mismatches; replaces the stored
    snapshot. Display only: nothing here changes any state. Needs the
    ``keying_report`` key scope. Never calls N Smart."""
    if not key.scope_keying_report:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")
    accepted = await nsmart_mismatch_service.replace_snapshot(db, payload.snapshot_at, payload.items)
    await db.commit()
    return NsmartMismatchResult(accepted=accepted)


@router.post("/nsmart-loan-status", response_model=NsmartLoanStatusResult)
async def post_nsmart_loan_status(
    payload: NsmartLoanStatusBatch,
    db: AsyncSession = Depends(get_db),
    key=Depends(require_export_key),
):
    """D61: the external tool reports N Smart's loan state per Pool device; the
    latest snapshot per device is stored. Display only: nothing here changes any
    state. Needs the ``keying_report`` key scope. Never calls N Smart."""
    if not key.scope_keying_report:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")
    accepted, rejected = await nsmart_loan_status_service.upsert_snapshot(db, payload.read_at, payload.devices)
    await db.commit()
    return NsmartLoanStatusResult(accepted=accepted, rejected=rejected)


@router.post("/nsmart-devices", response_model=NsmartDeviceResult)
async def post_nsmart_devices(
    payload: NsmartDeviceBatch,
    db: AsyncSession = Depends(get_db),
    key=Depends(require_export_key),
):
    """D52/D55: the N Smart connector worker upserts the hospital-wide equipment
    register by BCM Code. Needs the ``nsmart_sync`` key scope. Changes no
    equipment, transaction or state; this system never calls N Smart."""
    if not key.scope_nsmart_sync:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")
    r = await nsmart_register_service.upsert_devices(db, payload.synced_at, payload.items)
    await db.commit()
    return NsmartDeviceResult(inserted=r.inserted, updated=r.updated, unchanged=r.unchanged)


@router.post("/nsmart-devices/full-sync-complete", response_model=NsmartFullSyncResult)
async def post_nsmart_full_sync_complete(
    payload: NsmartFullSyncComplete,
    db: AsyncSession = Depends(get_db),
    key=Depends(require_export_key),
):
    """D55: the connector finished one full pass over N Smart. Devices not sent
    since ``started_at`` are marked "ไม่พบใน N Smart" (never deleted). Needs the
    ``nsmart_sync`` key scope."""
    if not key.scope_nsmart_sync:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")
    marked, total = await nsmart_register_service.complete_full_sync(db, payload.started_at)
    await db.commit()
    return NsmartFullSyncResult(marked_missing=marked, still_missing=total)



def _require_nsmart_sync(key) -> None:
    if not key.scope_nsmart_sync:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")


@router.post("/nsmart-pmcal", response_model=UpsertCounts)
async def post_nsmart_pmcal(payload: PmcalJobBatch, db: AsyncSession = Depends(get_db), key=Depends(require_export_key)):
    """D52 (PM/CAL PR2): the connector upserts PM/CAL work-order lines read from N Smart."""
    _require_nsmart_sync(key)
    r = await nsmart_sync_service.upsert_pmcal(db, payload.synced_at, payload.items)
    await db.commit()
    return UpsertCounts(inserted=r.inserted, updated=r.updated, unchanged=r.unchanged)


@router.post("/nsmart-pmcal/full-sync-complete", response_model=PmcalFullSyncResult)
async def post_nsmart_pmcal_complete(payload: PmcalFullSyncComplete, db: AsyncSession = Depends(get_db),
                                     key=Depends(require_export_key)):
    """A full pass of the given kinds finished: lines not sent since ``started_at`` are gone from N Smart."""
    _require_nsmart_sync(key)
    removed = await nsmart_sync_service.prune_pmcal(db, payload.started_at, list(set(payload.kinds)), payload.year)
    await db.commit()
    return PmcalFullSyncResult(removed=removed)


@router.put("/nsmart-form-options", status_code=status.HTTP_204_NO_CONTENT)
async def put_nsmart_form_options(payload: FormOptionsIn, db: AsyncSession = Depends(get_db),
                                  key=Depends(require_export_key)):
    """Dropdown choices of one N Smart close form (replaces the stored set)."""
    _require_nsmart_sync(key)
    await nsmart_sync_service.put_form_options(db, payload.form, payload.options, payload.synced_at)
    await db.commit()


@router.post("/nsmart-sync-status", status_code=status.HTTP_204_NO_CONTENT)
async def post_nsmart_sync_status(payload: SyncStatusIn, db: AsyncSession = Depends(get_db),
                                  key=Depends(require_export_key)):
    """The worker reports the end of each run (success or failure)."""
    _require_nsmart_sync(key)
    await nsmart_sync_service.record_status(db, payload)
    await db.commit()
