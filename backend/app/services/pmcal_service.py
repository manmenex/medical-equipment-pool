"""D51/D52 (PM/CAL PR3): read queries over the PM/CAL mirror (nsmart_pmcal_jobs).

Read-only. Never touches Pool tables except to look up the Pool device with the
same BCM Code (equipment_source = pool, not deleted) for a link.
"""
import csv
import io
from datetime import date, datetime, timedelta

from sqlalchemy import Select, String, and_, case, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.equipment import EQUIPMENT_SOURCE_POOL, Equipment
from app.models.nsmart_register import NsmartPmcalJob
from app.models.pmcal import PmcalReschedule
from app.utils.bkk_time import BKK

EXPORT_LIMIT = 20000


def today_bkk() -> date:
    return datetime.now(BKK).date()


def _due_date():
    """Owner 2026-12-21: the date a job is due by -- its latest non-cancelled
    reschedule (PR4) if any, else the N Smart plan date. Drives overdue/due."""
    latest = (
        select(PmcalReschedule.new_date)
        .where(PmcalReschedule.job_key == NsmartPmcalJob.job_key, PmcalReschedule.cancelled_at.is_(None))
        .order_by(PmcalReschedule.created_at.desc(), PmcalReschedule.id.desc())
        .limit(1)
        .scalar_subquery()
    )
    return func.coalesce(latest, NsmartPmcalJob.plan_date)


def _state_expr(today: date):
    due = _due_date()
    return case(
        (NsmartPmcalJob.complete_date.is_not(None), "done"),
        (and_(due.is_not(None), due < today), "overdue"),
        else_="due",
    )


def _pool_link():
    return (
        select(func.min(cast(Equipment.id, String)).label("eq_id"),  # PostgreSQL has no min(uuid)
                func.lower(func.trim(Equipment.bcm_code)).label("k"))
        .where(Equipment.equipment_source == EQUIPMENT_SOURCE_POOL, Equipment.deleted_at.is_(None),
               Equipment.bcm_code.is_not(None))
        .group_by(func.lower(func.trim(Equipment.bcm_code)))
        .subquery()
    )


def _filtered(today: date, *, kind=None, state=None, department=None, q=None, year=None,
              plan_from=None, plan_to=None) -> Select:
    pool = _pool_link()
    st = _state_expr(today).label("state")
    stmt = select(NsmartPmcalJob, st, pool.c.eq_id).outerjoin(pool, pool.c.k == NsmartPmcalJob.bcm_key)
    if kind:
        stmt = stmt.where(NsmartPmcalJob.kind == kind)
    if year:
        stmt = stmt.where(NsmartPmcalJob.pmcal_year == year)
    if department:
        stmt = stmt.where(NsmartPmcalJob.department == department)
    if plan_from:
        stmt = stmt.where(NsmartPmcalJob.plan_date >= plan_from)
    if plan_to:
        stmt = stmt.where(NsmartPmcalJob.plan_date <= plan_to)
    if state:
        stmt = stmt.where(_state_expr(today) == state)
    if q:
        # %, _ and \ in the search text are literal, not LIKE wildcards.
        text = q.strip().lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        like = f"%{text}%"
        cols = (func.coalesce(NsmartPmcalJob.bcm_code, ""), NsmartPmcalJob.work_order,
                func.coalesce(NsmartPmcalJob.item_no, ""), func.coalesce(NsmartPmcalJob.equipment_name, ""),
                func.coalesce(NsmartPmcalJob.serial_number, ""))
        stmt = stmt.where(or_(*(func.lower(c).like(like, escape="\\") for c in cols)))
    return stmt


def _order(stmt: Select) -> Select:
    # Earliest plan first, jobs without a plan date last; stable by key.
    return stmt.order_by(NsmartPmcalJob.plan_date.is_(None), NsmartPmcalJob.plan_date, NsmartPmcalJob.job_key)


async def list_jobs(db: AsyncSession, *, offset: int, limit: int, **filters):
    today = today_bkk()
    stmt = _filtered(today, **filters)
    total = (await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar_one()
    rows = (await db.execute(_order(stmt).offset(offset).limit(limit))).all()
    last = (await db.execute(select(func.max(NsmartPmcalJob.synced_at)))).scalar_one()
    return rows, total, last


async def summary(db: AsyncSession, *, year: int | None = None, department: str | None = None):
    today = today_bkk()
    month_start = today.replace(day=1)
    month_end = date(today.year + (today.month == 12), today.month % 12 + 1, 1)
    st = _state_expr(today)
    stmt = select(
        NsmartPmcalJob.kind,
        func.count(),
        func.sum(case((st == "done", 1), else_=0)),
        func.sum(case((st == "overdue", 1), else_=0)),
        func.sum(case((st == "due", 1), else_=0)),
        func.sum(case((and_(st == "due", _due_date() >= month_start,
                            _due_date() < month_end), 1), else_=0)),
    ).group_by(NsmartPmcalJob.kind)
    if year:
        stmt = stmt.where(NsmartPmcalJob.pmcal_year == year)
    if department:
        stmt = stmt.where(NsmartPmcalJob.department == department)
    by_kind = {r[0]: r for r in (await db.execute(stmt)).all()}
    kinds = []
    for k in ("PM", "CAL"):
        r = by_kind.get(k)
        kinds.append({"kind": k, "total": r[1] if r else 0, "done": int(r[2] or 0) if r else 0,
                      "overdue": int(r[3] or 0) if r else 0, "due": int(r[4] or 0) if r else 0,
                      "due_this_month": int(r[5] or 0) if r else 0})
    departments = [d for (d,) in (await db.execute(
        select(NsmartPmcalJob.department).where(NsmartPmcalJob.department.is_not(None))
        .distinct().order_by(NsmartPmcalJob.department))).all()]
    years = [y for (y,) in (await db.execute(
        select(NsmartPmcalJob.pmcal_year).where(NsmartPmcalJob.pmcal_year.is_not(None))
        .distinct().order_by(NsmartPmcalJob.pmcal_year.desc()))).all()]
    last = (await db.execute(select(func.max(NsmartPmcalJob.synced_at)))).scalar_one()
    return {"kinds": kinds, "departments": departments, "years": years, "last_synced_at": last}


CSV_COLUMNS = [
    ("ประเภท", "kind"), ("ใบงาน", "work_order"), ("Item No", "item_no"), ("BCM Code", "bcm_code"),
    ("ชื่อเครื่อง", "equipment_name"), ("หน่วยงาน", "department"), ("ยี่ห้อ", "brand"), ("รุ่น", "model"),
    ("Serial", "serial_number"), ("ความเสี่ยง", "risk_level"), ("ชนิดงาน", "job_type"), ("ผู้ให้บริการ", "vendor"),
    ("ทีม", "team"), ("ความถี่ (เดือน)", "frequency_months"), ("วันที่แผน", "plan_date"),
    ("วันที่เสร็จ", "complete_date"), ("สถานะ N Smart", "job_status"), ("ผล", "result"),
    ("มีไฟล์แนบ", "has_attachment"), ("ปีแผน", "pmcal_year"),
]
STATE_TH = {"done": "เสร็จแล้ว", "overdue": "เลยกำหนด", "due": "ยังไม่ถึง/ถึงกำหนด"}


def _cell(v):
    if v is None:
        return ""
    if isinstance(v, bool):
        return "มี" if v else "ไม่มี"
    s = str(v)
    # Spreadsheet formula injection guard (same idea as the Pool exports).
    return "'" + s if s[:1] in ("=", "+", "-", "@", "\t", "\r") else s


async def _export_rows(db: AsyncSession, filters: dict):
    today = today_bkk()
    rows = (await db.execute(_order(_filtered(today, **filters)).limit(EXPORT_LIMIT))).all()
    header = [h for h, _ in CSV_COLUMNS] + ["สถานะ (คำนวณ)"]
    body = [[_cell(getattr(job, f)) for _, f in CSV_COLUMNS] + [STATE_TH[state]] for job, state, _eq in rows]
    return header, body


async def export_csv(db: AsyncSession, **filters) -> bytes:
    header, body = await _export_rows(db, filters)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(header)
    w.writerows(body)
    return ("\ufeff" + buf.getvalue()).encode("utf-8")  # BOM so Excel reads Thai


async def export_xlsx(db: AsyncSession, **filters) -> bytes:
    from openpyxl import Workbook

    header, body = await _export_rows(db, filters)
    wb = Workbook()
    ws = wb.active
    ws.title = "PM-CAL"
    ws.append(header)
    for row in body:
        # Every cell is written as text (data_type "s"), never as a formula.
        ws.append(row)
        for c in ws[ws.max_row]:
            c.data_type = "s"
    ws.freeze_panes = "A2"
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def _counts(st):
    return (
        func.count(),
        func.sum(case((st == "done", 1), else_=0)),
        func.sum(case((st == "overdue", 1), else_=0)),
        func.sum(case((st == "due", 1), else_=0)),
    )


async def by_department(db: AsyncSession, **filters):
    """Counts per department over the same filters as the job list."""
    today = today_bkk()
    sub = _filtered(today, **filters).subquery()
    st = sub.c.state
    stmt = (select(sub.c.department, *_counts(st)).group_by(sub.c.department)
            .order_by(sub.c.department.is_(None), sub.c.department))
    return [{"department": d, "total": t, "done": int(a or 0), "overdue": int(b or 0), "due": int(c or 0)}
            for d, t, a, b, c in (await db.execute(stmt)).all()]


async def calendar(db: AsyncSession, month_start: date, **filters):
    """Counts per plan day and kind for one month, over the same filters."""
    month_end = date(month_start.year + (month_start.month == 12), month_start.month % 12 + 1, 1)
    today = today_bkk()
    filters = {**filters, "plan_from": month_start, "plan_to": month_end - timedelta(days=1)}
    sub = _filtered(today, **filters).subquery()
    st = sub.c.state
    stmt = (select(sub.c.plan_date, sub.c.kind, *_counts(st))
            .group_by(sub.c.plan_date, sub.c.kind).order_by(sub.c.plan_date, sub.c.kind))
    return [{"day": d, "kind": k, "total": t, "done": int(a or 0), "overdue": int(b or 0), "due": int(c or 0)}
            for d, k, t, a, b, c in (await db.execute(stmt)).all()]
