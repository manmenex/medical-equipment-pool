"""Roadmap PR34 (Owner Governance 2026-11-26 D15/D16): the standby summary.

Read-mostly. Computes, for one (date, cut-off), the infusion-pump Standby
numbers per ward, the BME stock (devices / chargers / clamps / ready) and the
pneumatic-pump counts, then layers staff-edited override values on top
(system and edited values are both kept). Nothing here reads or emits an HN:
the only patient-related input is the ``has_hn`` indicator (and, for an HN
added later, the instant it was added, ``hn_added_at``).

Time model (Asia/Bangkok): the summary ``date`` is a PR30 report date D.
``night`` = 08:00 on D (end of the Night shift that began 20:00 on D-1),
``day`` = 20:00 on D (end of Day shift D). The "business day" used for
"returned today" is the PR30 report day: from 20:00 on D-1 up to the cut-off.
Boundaries are strict clock times (no D6 grace attribution here).

Reconstruction as of the cut-off (past dates work from stored timestamps):

- A transaction is *open at the cut-off* when it was dispatched at or before the
  cut-off and was not received at or before it. A transaction closed by
  re-dispatch (no receipt) ended when the next dispatch of the same equipment
  began.
- A dispatch is *Standby* at the cut-off when it was open and had no HN then:
  ``has_hn`` is false, or the HN was added after the cut-off (``hn_added_at``).
- BME devices at pool = equipment of the infusion category that is not open at
  the cut-off. APPROXIMATION: equipment status history is not stored, so
  equipment that is currently ``unavailable_defective`` / ``decommissioned`` /
  soft-deleted / returned to owner is excluded, and equipment created after the
  cut-off is excluded; a device that was defective at the cut-off but has since
  been repaired is counted as at pool.
- Chargers / clamps at pool = staff baseline (with the instant it was set) +
  receipts with that item checked - dispatches with that item checked, between
  the baseline instant (exclusive) and the cut-off (inclusive). A NULL
  (unrecorded) check counts as present. Approximate by nature (manual
  correction expected); not available (None) before a baseline exists or when
  the cut-off precedes it.
- Ready = min(devices, chargers, clamps) of the *effective* component values.
"""
import re
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import Request
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import (
    AUDIT_ACTION_CREATE,
    AUDIT_ACTION_DELETE,
    AUDIT_ACTION_UPDATE,
    AUDIT_ENTITY_STANDBY_CONFIG,
    AUDIT_ENTITY_STANDBY_OVERRIDE,
    record_audit_event,
)
from app.core.exceptions import InvalidInputError, ResourceNotFoundError
from app.models.equipment import Equipment, EquipmentStatus
from app.models.export import NsmartTypeCount
from app.models.master_data import EquipmentCategory
from app.models.standby_summary import (
    CUTOFFS,
    ROLE_INFUSION,
    ROLE_PNEUMATIC,
    STANDBY_ROLES,
    StandbySummaryConfig,
    StandbySummaryOverride,
)
from app.services.daily_report_service import ROLE_BED, category_role
from app.models.transaction import BorrowTransaction, TransactionStatus
from app.schemas.checklist import report_columns
from app.services import daily_report_service

_BKK = ZoneInfo("Asia/Bangkok")
_CUTOFF_TIME = {"night": time(8, 0), "day": time(20, 0)}
_DAY_START_LOCAL = time(20, 0)  # PR30 report day starts at 20:00 on D-1


KEY_BME_DEVICES = "bme_devices"
KEY_CHARGERS = "chargers"
KEY_CLAMPS = "clamps"
KEY_READY = "ready"
KEY_PNEUMATIC_IN_USE = "pneumatic_in_use"
KEY_PNEUMATIC_RETURNED = "pneumatic_returned"
# D35: N Smart's "ถูกยืม" is the in-use number for these types while its snapshot is fresh.
NSMART_PNEUMATIC_TYPE = "PNEUMATIC PUMP"
# ONE N Smart type (a single row on its page), shown as "Bed Alarms" (the app's wording).
NSMART_BED_TYPE = "ALARMS, OCCUPANCY, BED"
BED_LABEL = "Bed Alarms"
NSMART_FRESH_FOR = timedelta(hours=1)
# A snapshot is not applied to a cut-off that ended more than this long before it was read.
NSMART_CUTOFF_WINDOW = timedelta(hours=12)
INFUSION_FIXED_KEYS = (KEY_BME_DEVICES, KEY_CHARGERS, KEY_CLAMPS, KEY_READY)
PNEUMATIC_KEYS = (KEY_PNEUMATIC_IN_USE, KEY_PNEUMATIC_RETURNED)
WARD_KEY_PREFIX = "ward:"
MAX_OVERRIDE_VALUE = 9999

APPROXIMATIONS = [
    "จำนวนเครื่อง/สายชาร์จ/Clamp ที่คลังเป็นค่าประมาณ (คำนวณจาก baseline และรายการเช็กตอนส่ง/รับ) แก้ไขเองได้",
    "สถานะเครื่องย้อนหลังไม่ได้เก็บ: เครื่องที่ชำรุดหรือปลดระวางในปัจจุบันจะไม่ถูกนับ",
]


# --------------------------------------------------------------------------
# Time windows (pure)
# --------------------------------------------------------------------------


def validate_cutoff(cutoff: str) -> str:
    if cutoff not in CUTOFFS:
        raise InvalidInputError("'cutoff' must be 'night' or 'day'")
    return cutoff


def cutoff_instant(summary_date: date, cutoff: str) -> datetime:
    """Aware UTC instant of the cut-off: night = 08:00, day = 20:00 Asia/Bangkok on the date."""
    validate_cutoff(cutoff)
    return datetime.combine(summary_date, _CUTOFF_TIME[cutoff], tzinfo=_BKK).astimezone(timezone.utc)


def business_day_start(summary_date: date) -> datetime:
    """Aware UTC start of the summary's business day (PR30 report day): 20:00 on D-1."""
    return datetime.combine(summary_date - timedelta(days=1), _DAY_START_LOCAL, tzinfo=_BKK).astimezone(timezone.utc)


def _n(text: str) -> str:
    return " ".join((text or "").split()).casefold()


def ward_key(label: str) -> str:
    return f"{WARD_KEY_PREFIX}{label}"


def section_for_key(field_key: str) -> str:
    if field_key in PNEUMATIC_KEYS:
        return ROLE_PNEUMATIC
    if field_key in INFUSION_FIXED_KEYS:
        return ROLE_INFUSION
    if field_key.startswith(WARD_KEY_PREFIX) and 0 < len(field_key) - len(WARD_KEY_PREFIX) <= 100:
        return ROLE_INFUSION
    raise InvalidInputError("Unknown standby summary field_key")


# --------------------------------------------------------------------------
# Values
# --------------------------------------------------------------------------


@dataclass
class FieldValue:
    key: str
    label: str
    system_value: int | None
    override_value: int | None = None
    # Ward rows only: the Owner's report layout grouping (รูปแบบการจ่ายเครื่อง / ประเภทการรักษา).
    mode: str | None = None
    treatment: str | None = None
    # Ward rows only: shown in the LINE copy text (admin-mapped, standby or edited).
    in_text: bool = True
    text_order: int = 10**6
    text_label: str = ""

    @property
    def effective_value(self) -> int | None:
        return self.override_value if self.override_value is not None else self.system_value


@dataclass
class Baseline:
    chargers: int | None
    clamps: int | None
    set_at: datetime | None


@dataclass
class LoanLine:
    """D35: one in-use ("ถูกยืม") number for a type outside the infusion block."""

    type: str
    value: int | None
    from_nsmart: bool


@dataclass
class StandbySummary:
    summary_date: date
    cutoff: str
    cutoff_at: datetime
    business_day_start: datetime
    infusion_categories: list[str]
    pneumatic_categories: list[str]
    wards: list[FieldValue]
    bme_devices: FieldValue
    chargers: FieldValue
    clamps: FieldValue
    ready: FieldValue
    baseline: Baseline
    pneumatic_in_use: FieldValue
    pneumatic_returned: FieldValue
    # D35: ALARMS / OCCUPANCY / BED loan lines, and the N Smart snapshot state.
    loans: list[LoanLine] = field(default_factory=list)
    nsmart_reported_at: datetime | None = None  # set only when the snapshot is in use
    nsmart_stale_at: datetime | None = None  # a snapshot exists but is too old / not for this cut-off


# --------------------------------------------------------------------------
# Category / config resolution
# --------------------------------------------------------------------------


async def get_config(db: AsyncSession, role: str) -> StandbySummaryConfig | None:
    return (
        await db.execute(select(StandbySummaryConfig).where(StandbySummaryConfig.category_role == role))
    ).scalar_one_or_none()


async def resolve_categories(db: AsyncSession, role: str) -> list[EquipmentCategory]:
    """The explicit category of the role's config, else every category whose
    name matches the role's default pattern (/infusion/i, /pneumatic/i)."""
    cfg = await get_config(db, role)
    if cfg is not None and cfg.category_id is not None:
        cat = await db.get(EquipmentCategory, cfg.category_id)
        return [cat] if cat is not None else []
    cats = (await db.execute(select(EquipmentCategory).order_by(EquipmentCategory.name))).scalars().all()
    return [c for c in cats if category_role(c.name) == role]


def _present(checks: dict | None, item: str) -> bool:
    """A recorded check counts as absent only when explicitly False; NULL
    (not recorded) or unreadable counts as present."""
    try:
        return report_columns(checks)[item] is not False
    except Exception:
        return True


# --------------------------------------------------------------------------
# Reconstruction
# --------------------------------------------------------------------------


@dataclass
class _Tx:
    id: uuid.UUID
    equipment_id: uuid.UUID
    borrowed_at: datetime
    returned_at: datetime | None
    status: TransactionStatus
    close_reason: str | None
    ward_id: uuid.UUID | None
    has_hn: bool
    hn_added_at: datetime | None


async def _open_at_cutoff(db: AsyncSession, equipment_ids: set[uuid.UUID], cutoff_at: datetime) -> list[_Tx]:
    """Transactions of the given equipment that were open at the cut-off."""
    return (await _open_at_cutoffs(db, equipment_ids, [cutoff_at]))[cutoff_at]


async def _open_at_cutoffs(
    db: AsyncSession, equipment_ids: set[uuid.UUID], cutoffs: list[datetime]
) -> dict[datetime, list[_Tx]]:
    """Open transactions at each of several cut-offs from ONE query (the rows up to
    the latest cut-off are filtered per cut-off in memory)."""
    if not equipment_ids:
        return {c: [] for c in cutoffs}
    tx = BorrowTransaction
    rows = (
        await db.execute(
            select(
                tx.id,
                tx.equipment_id,
                tx.borrowed_at,
                tx.returned_at,
                tx.status,
                tx.close_reason,
                tx.ward_id,
                tx.has_hn,
                tx.hn_added_at,
            )
            .where(
                tx.equipment_id.in_(equipment_ids),
                tx.borrowed_at <= max(cutoffs),
                tx.status != TransactionStatus.VOIDED,
            )
            .order_by(tx.equipment_id, tx.borrowed_at, tx.id)
        )
    ).all()
    all_txs = [_Tx(*r) for r in rows]
    out: dict[datetime, list[_Tx]] = {}
    for cutoff_at in cutoffs:
        by_equipment: dict[uuid.UUID, list[_Tx]] = {}
        for t in all_txs:
            if t.borrowed_at <= cutoff_at:
                by_equipment.setdefault(t.equipment_id, []).append(t)
        open_txs: list[_Tx] = []
        for txs in by_equipment.values():
            for i, t in enumerate(txs):
                if t.returned_at is not None:
                    is_open = t.returned_at > cutoff_at
                elif t.status == TransactionStatus.OPEN:
                    is_open = True
                else:
                    # Closed without a receipt (re-dispatch): ended when the next
                    # dispatch of the same equipment began; if that dispatch is
                    # after the cut-off it was still open at the cut-off.
                    is_open = i == len(txs) - 1 and t.close_reason is not None
                if is_open:
                    open_txs.append(t)
        out[cutoff_at] = open_txs
    return out


def _no_hn_at(t: _Tx, cutoff_at: datetime) -> bool:
    return (not t.has_hn) or (t.hn_added_at is not None and t.hn_added_at > cutoff_at)


async def _category_equipment(db: AsyncSession, categories: list[EquipmentCategory]):
    """Only the columns the summary reads (id, status, created_at), not whole
    ORM rows: this runs over every device of the category on each request."""
    if not categories:
        return []
    # Roadmap PR33 (D14): devices returned to their owner leave all counts.
    return (
        await db.execute(
            select(Equipment.id, Equipment.status, Equipment.created_at).where(
                Equipment.category_id.in_([c.id for c in categories]),
                Equipment.deleted_at.is_(None),
                Equipment.returned_to_owner_at.is_(None),
            )
        )
    ).all()


async def _stock_delta(
    db: AsyncSession, categories: list[EquipmentCategory], after: datetime, cutoff_at: datetime
) -> tuple[int, int]:
    """(chargers, clamps) net change at the pool in (after, cutoff_at]."""
    if not categories:
        return 0, 0
    tx = BorrowTransaction
    ids = [c.id for c in categories]
    out = {"charger": 0, "clamp": 0}
    dispatches = (
        await db.execute(
            select(tx.dispatch_checks)
            .join(Equipment, Equipment.id == tx.equipment_id)
            .where(
                Equipment.category_id.in_(ids),
                tx.borrowed_at > after,
                tx.borrowed_at <= cutoff_at,
                tx.status != TransactionStatus.VOIDED,
            )
        )
    ).all()
    receipts = (
        await db.execute(
            select(tx.receipt_checks)
            .join(Equipment, Equipment.id == tx.equipment_id)
            .where(
                Equipment.category_id.in_(ids),
                tx.status != TransactionStatus.VOIDED,
                tx.returned_at.is_not(None),
                tx.returned_at > after,
                tx.returned_at <= cutoff_at,
            )
        )
    ).all()
    for (checks,) in dispatches:
        for item in out:
            if _present(checks, item):
                out[item] -= 1
    for (checks,) in receipts:
        for item in out:
            if _present(checks, item):
                out[item] += 1
    return out["charger"], out["clamp"]


# --------------------------------------------------------------------------
# Build
# --------------------------------------------------------------------------


async def _overrides_both(db: AsyncSession, summary_date: date) -> dict[str, dict[str, int]]:
    """Stored edits of both cut-offs of the date (one query): {cutoff: {field_key: value}}."""
    rows = (
        await db.execute(select(StandbySummaryOverride).where(StandbySummaryOverride.summary_date == summary_date))
    ).scalars().all()
    out: dict[str, dict[str, int]] = {c: {} for c in CUTOFFS}
    for r in rows:
        out.setdefault(r.cutoff, {})[r.field_key] = r.value
    return out


async def _nsmart_snapshot(
    db: AsyncSession, cutoff_at: datetime, now: datetime
) -> tuple[dict[str, int], datetime | None, datetime | None]:
    """(lent by normalised type, reported_at when usable, reported_at when stale).
    Usable = reported within the last hour AND the cut-off is not more than
    12 hours older than the reading (a past date is never overwritten by today's counts)."""
    rows = (await db.execute(select(NsmartTypeCount))).scalars().all()
    if not rows:
        return {}, None, None
    reported_at = max(r.reported_at for r in rows)
    if now - reported_at <= NSMART_FRESH_FOR and cutoff_at >= reported_at - NSMART_CUTOFF_WINDOW:
        return {_n(r.equipment_type): r.lent for r in rows}, reported_at, None
    return {}, None, reported_at


async def _own_in_use_bed(db: AsyncSession, cutoff_at: datetime) -> int | None:
    """Own in-use count of the categories matching the bed-alarm type (name equals the
    N Smart type case/space-insensitively, or the usual bed-alarm category names);
    None when no such category exists."""
    cats = [
        c
        for c in (await db.execute(select(EquipmentCategory))).scalars().all()
        if _n(c.name) == _n(NSMART_BED_TYPE) or category_role(c.name) == ROLE_BED
    ]
    if not cats:
        return None
    eq = await _category_equipment(db, cats)
    return len(await _open_at_cutoff(db, {e.id for e in eq}, cutoff_at))


async def build_summary(
    db: AsyncSession, summary_date: date, cutoff: str, now: datetime | None = None
) -> StandbySummary:
    validate_cutoff(cutoff)
    now = now or datetime.now(timezone.utc)
    cutoff_at = cutoff_instant(summary_date, cutoff)
    day_start = business_day_start(summary_date)
    both_overrides = await _overrides_both(db, summary_date)
    overrides = both_overrides.get(cutoff, {})

    infusion_cats = await resolve_categories(db, ROLE_INFUSION)
    pneumatic_cats = await resolve_categories(db, ROLE_PNEUMATIC)

    # ---- infusion pump
    equipment = await _category_equipment(db, infusion_cats)
    other = "day" if cutoff == "night" else "night"
    other_at = cutoff_instant(summary_date, other)
    open_by_cutoff = await _open_at_cutoffs(db, {e.id for e in equipment}, [cutoff_at, other_at])
    open_txs = open_by_cutoff[cutoff_at]
    open_equipment_ids = {t.equipment_id for t in open_txs}
    mappings = await daily_report_service.load_ward_mappings(db)

    # D18: one row per ward (never merged), grouped/ordered by the Owner's report
    # layout; wards outside the layout are listed only when admin-mapped, on
    # standby, or carrying a stored edit.
    def _standby_counts(txs: list[_Tx], at: datetime) -> dict[uuid.UUID | None, int]:
        out: dict[uuid.UUID | None, int] = {}
        for t in txs:
            if _no_hn_at(t, at):
                key = t.ward_id if t.ward_id in mappings else None
                out[key] = out.get(key, 0) + 1
        return out

    standby_by_ward = _standby_counts(open_txs, cutoff_at)
    # The LINE skeleton must not depend on the cut-off: a ward with standby (or a
    # stored edit) at EITHER cut-off of the date has its line at both (zero shows "-").
    other_standby = _standby_counts(open_by_cutoff[other_at], other_at)
    other_overrides = both_overrides.get(other, {})
    seen_standby = set(standby_by_ward) | set(other_standby)
    overrides_any = {**other_overrides, **overrides}
    extra = [daily_report_service.UNSPECIFIED_LABEL] if None in seen_standby else []
    # Older stored edits are keyed by the per-ward label (admin label / ward name);
    # those wards have rows, so such keys are not ward-less extra rows.
    old_labels = {_n(x) for x in daily_report_service.ward_row_labels(mappings).values()}
    extra += sorted(
        k[len(WARD_KEY_PREFIX):]
        for k in overrides_any
        if k.startswith(WARD_KEY_PREFIX) and k[len(WARD_KEY_PREFIX):] and _n(k[len(WARD_KEY_PREFIX):]) not in old_labels
    )
    ward_rows = daily_report_service.build_ward_rows(mappings, {w for w in seen_standby if w}, extra)
    wards = []
    for r in ward_rows:
        override = overrides.get(ward_key(r.label))
        if override is None and len(r.ward_ids) == 1 and r.text_label:
            # Read-time fallback: edit stored under the previous per-ward key.
            override = overrides.get(ward_key(r.text_label))
        system = sum(standby_by_ward.get(w, 0) for w in r.ward_ids) if r.ward_ids else (
            standby_by_ward.get(None, 0) if r.label == daily_report_service.UNSPECIFIED_LABEL else 0
        )
        other_seen = (
            bool(r.ward_ids) and any(other_standby.get(w) for w in r.ward_ids)
        ) or (r.label == daily_report_service.UNSPECIFIED_LABEL and bool(other_standby.get(None))) or (
            ward_key(r.label) in other_overrides
            or (len(r.ward_ids) == 1 and bool(r.text_label) and ward_key(r.text_label) in other_overrides)
        )
        wards.append(
            FieldValue(
                key=ward_key(r.label),
                label=r.label,
                system_value=system,
                override_value=override,
                mode=r.mode,
                treatment=r.treatment,
                # LINE text: every admin-mapped ward (even at zero), plus any with standby or an edit.
                text_order=r.sort_order,
                text_label=r.text_label,
                in_text=(r.ward_id is not None and r.listed) or bool(system) or override is not None or other_seen,
            )
        )

    created_ok = [e for e in equipment if e.created_at is None or e.created_at <= cutoff_at]
    devices = sum(
        1
        for e in created_ok
        if e.status in (EquipmentStatus.AVAILABLE_AT_POOL, EquipmentStatus.ISSUED_TO_WARD)
        and e.id not in open_equipment_ids
    )
    devices_f = FieldValue(KEY_BME_DEVICES, "BME เครื่องใหม่", devices, overrides.get(KEY_BME_DEVICES))

    cfg = await get_config(db, ROLE_INFUSION)
    baseline = Baseline(
        chargers=cfg.chargers if cfg else None,
        clamps=cfg.clamps if cfg else None,
        set_at=cfg.baseline_set_at if cfg else None,
    )
    chargers_sys: int | None = None
    clamps_sys: int | None = None
    if baseline.set_at is not None and baseline.set_at <= cutoff_at:
        dc, dk = await _stock_delta(db, infusion_cats, baseline.set_at, cutoff_at)
        if baseline.chargers is not None:
            chargers_sys = max(0, baseline.chargers + dc)
        if baseline.clamps is not None:
            clamps_sys = max(0, baseline.clamps + dk)
    chargers_f = FieldValue(KEY_CHARGERS, "สายชาร์จ", chargers_sys, overrides.get(KEY_CHARGERS))
    clamps_f = FieldValue(KEY_CLAMPS, "Clamp", clamps_sys, overrides.get(KEY_CLAMPS))
    parts = [devices_f.effective_value, chargers_f.effective_value, clamps_f.effective_value]
    ready_sys = None if any(p is None for p in parts) else min(parts)
    ready_f = FieldValue(KEY_READY, "พร้อมใช้งาน", ready_sys, overrides.get(KEY_READY))

    # ---- pneumatic pump
    p_equipment = await _category_equipment(db, pneumatic_cats)
    p_open = await _open_at_cutoff(db, {e.id for e in p_equipment}, cutoff_at)
    p_ids = {e.id for e in p_equipment}
    returned = 0
    if p_ids:
        returned = (
            await db.execute(
                select(func.count(BorrowTransaction.id)).where(
                    BorrowTransaction.equipment_id.in_(p_ids),
                    BorrowTransaction.status != TransactionStatus.VOIDED,
                    BorrowTransaction.returned_at.is_not(None),
                    BorrowTransaction.returned_at >= day_start,
                    BorrowTransaction.returned_at <= cutoff_at,
                )
            )
        ).scalar_one()

    lent, nsmart_at, stale_at = await _nsmart_snapshot(db, cutoff_at, now)
    pneu_own = len(p_open)
    pneu_nsmart = lent.get(_n(NSMART_PNEUMATIC_TYPE))
    pneu_system = pneu_nsmart if pneu_nsmart is not None else pneu_own
    bed_nsmart = lent.get(_n(NSMART_BED_TYPE))
    if bed_nsmart is not None:
        loans = [LoanLine(BED_LABEL, bed_nsmart, True)]
    else:
        loans = [LoanLine(BED_LABEL, await _own_in_use_bed(db, cutoff_at), False)]

    return StandbySummary(
        summary_date=summary_date,
        cutoff=cutoff,
        cutoff_at=cutoff_at,
        business_day_start=day_start,
        infusion_categories=[c.name for c in infusion_cats],
        pneumatic_categories=[c.name for c in pneumatic_cats],
        wards=wards,
        bme_devices=devices_f,
        chargers=chargers_f,
        clamps=clamps_f,
        ready=ready_f,
        baseline=baseline,
        pneumatic_in_use=FieldValue(
            KEY_PNEUMATIC_IN_USE, "เครื่องที่ใช้งานอยู่", pneu_system, overrides.get(KEY_PNEUMATIC_IN_USE)
        ),
        pneumatic_returned=FieldValue(
            KEY_PNEUMATIC_RETURNED, "รับคืนเครื่องวันนี้", returned, overrides.get(KEY_PNEUMATIC_RETURNED)
        ),
        loans=loans,
        nsmart_reported_at=nsmart_at,
        nsmart_stale_at=stale_at,
    )


def standby_columns(summary: StandbySummary) -> tuple[dict[str, int], dict[str, int]]:
    """Excel "Stand By" columns: (effective values incl. staff edits = what the LINE
    text shows, system-computed values), keyed by row label, zeros omitted."""
    effective = {w.label: w.effective_value for w in summary.wards if w.effective_value}
    system = {w.label: w.system_value for w in summary.wards if w.system_value}
    return effective, system


async def standby_by_label(
    db: AsyncSession, report_date: date, cutoff: str = "day"
) -> tuple[dict[str, int], dict[str, int]]:
    return standby_columns(await build_summary(db, report_date, cutoff))


# --------------------------------------------------------------------------
# LINE-style copy text
# --------------------------------------------------------------------------


def _num(v: int | None) -> str:
    """D36: ward lines show "-" for zero or missing."""
    return "-" if not v else str(v)


def _lit(v: int | None) -> str:
    """D36: BME / ready / chargers / clamps / pneumatic lines show the literal number, 0 included;
    "-" only when the value is unknown (None, e.g. no charger/clamp baseline yet)."""
    return "-" if v is None else str(v)


# D36 (Owner 2026-12-02): the Night and Day LINE messages have DIFFERENT lines.
# Each template is the fixed ordered list of (printed label, Standby row label);
# the row label is the layout slot label used by the page table / daily Excel
# (see daily_report_service.WARD_LAYOUT). A row the system does not have prints
# "-". Rows not listed for a cut-off are not shown in that cut-off's text.
LINE_WARD_TEMPLATES: dict[str, tuple[tuple[str, str], ...]] = {
    "day": (
        ("W5A", "Ward 5"), ("W6A", "Ward 6"), ("W7A", "Ward 7"), ("W8A", "Ward 8"),
        ("W9A", "Ward 9"), ("W10A", "Ward 10"), ("W11A", "Ward 11"),
        ("W4B", "W4B"), ("W5B", "W5B"), ("W6B", "W6B"),
        ("ICU3", "ICU3"), ("RR", "RR"), ("ER", "ER"),
    ),
    "night": (
        ("W11", "Ward 11"), ("W10", "Ward 10"), ("W9", "Ward 9"), ("W8", "Ward 8"),
        ("W7", "Ward 7"), ("W6", "Ward 6"), ("W5", "Ward 5"),
        ("RR", "RR"), ("ICU 3", "ICU3"),
        ("GI", "Gastroenterology Clinic"), ("HEMO", "Hemodialysis Clinic"),
        ("MED", "Internal Medicine Clinic"), ("ONCO", "Oncology Clinic"), ("PED", "Pediatrics Clinic"),
        ("ER", "ER"),
        ("W6 B", "W6B"), ("W5 B", "W5B"), ("W4 B", "W4B"),
    ),
}


def _line_date(d: date, cutoff: str) -> str:
    # Day: dd/mm/yyyy zero-padded; Night: d/m/yyyy not padded (as the staff write them).
    return f"{d.day:02d}/{d.month:02d}/{d.year}" if cutoff == "day" else f"{d.day}/{d.month}/{d.year}"


def render_text(summary: StandbySummary, excluded_keys: frozenset[str] | set[str] = frozenset()) -> str:
    """D36: the LINE text for ``summary.cutoff`` (Day and Night differ); effective (edited) values."""
    rows = {_n(w.label): w for w in summary.wards}
    lines = ["Infusion pump standby", "", _line_date(summary.summary_date, summary.cutoff), ""]
    for printed, row_label in LINE_WARD_TEMPLATES[summary.cutoff]:
        w = rows.get(_n(row_label))
        if w is not None and w.key in excluded_keys:
            continue
        lines.append(f"{printed} = {_num(w.effective_value if w else None)} เครื่อง")
    if summary.cutoff == "night":
        lines.append("")  # Night only: a blank line before BME
    # Day and Night share this tail.
    lines += [
        f"BME = เครื่องใหม่ {_lit(summary.bme_devices.effective_value)} เครื่อง",
        f"🟢พร้อมใช้งาน {_lit(summary.ready.effective_value)} เครื่อง",
        f"สายชาร์จ = {_lit(summary.chargers.effective_value)}  Clamp = {_lit(summary.clamps.effective_value)}",
        "🟡 Pneumatic PUMP🟡",
        f"เครื่องที่ใช้งานอยู่ ⏩ : {_lit(summary.pneumatic_in_use.effective_value)}",
        f"รับคืนเครื่องวันนี้ ⏩ : {_lit(summary.pneumatic_returned.effective_value)}",
    ]
    # D35: same lines at both cut-offs; the source line says where the in-use numbers came from.
    lines += [f"{ln.type} ⏩ : {_num(ln.value)}" for ln in summary.loans]
    lines.append(nsmart_source_text(summary))
    return "\n".join(lines)


def nsmart_time_text(at: datetime) -> str:
    return at.astimezone(_BKK).strftime("%H:%M")


def nsmart_source_text(summary: StandbySummary) -> str:
    if summary.nsmart_reported_at is not None:
        return f"ตัวเลขจาก N Smart เวลา {nsmart_time_text(summary.nsmart_reported_at)}"
    return "ตัวเลขจากระบบเอง (ไม่มีข้อมูล N Smart ที่ใหม่กว่า 1 ชม.)"


# --------------------------------------------------------------------------
# Writes (overrides, baseline, category mapping) -- all audited
# --------------------------------------------------------------------------


async def set_override(db: AsyncSession, **kwargs) -> StandbySummaryOverride | None:
    """Race-safe upsert: two concurrent first edits of the same key collide on
    the unique (date, cut-off, field_key) constraint; the loser rolls back and
    retries once, now finding the row and updating it. Never a 500."""
    try:
        return await _set_override_once(db, **kwargs)
    except IntegrityError:
        await db.rollback()
        return await _set_override_once(db, **kwargs)


async def _set_override_once(
    db: AsyncSession,
    *,
    summary_date: date,
    cutoff: str,
    field_key: str,
    value: int | None,
    actor_user_id: uuid.UUID,
    request: Request | None,
) -> StandbySummaryOverride | None:
    """Create/replace the edited value; ``value=None`` removes it (reset)."""
    validate_cutoff(cutoff)
    section = section_for_key(field_key)
    if value is not None and not 0 <= value <= MAX_OVERRIDE_VALUE:
        raise InvalidInputError(f"'value' must be between 0 and {MAX_OVERRIDE_VALUE}")
    row = (
        await db.execute(
            select(StandbySummaryOverride).where(
                StandbySummaryOverride.summary_date == summary_date,
                StandbySummaryOverride.cutoff == cutoff,
                StandbySummaryOverride.field_key == field_key,
            )
        )
    ).scalar_one_or_none()
    ident = {"summary_date": summary_date.isoformat(), "cutoff": cutoff, "field_key": field_key}
    now = datetime.now(timezone.utc)
    if value is None:
        if row is None:
            return None
        before = {**ident, "value": row.value}
        entity_id = row.id
        await db.delete(row)
        await record_audit_event(
            db,
            actor_user_id=actor_user_id,
            action=AUDIT_ACTION_DELETE,
            entity_type=AUDIT_ENTITY_STANDBY_OVERRIDE,
            entity_id=entity_id,
            before=before,
            request=request,
        )
        await db.commit()
        return None
    before = None
    action = AUDIT_ACTION_CREATE
    if row is None:
        row = StandbySummaryOverride(summary_date=summary_date, cutoff=cutoff, section=section, field_key=field_key)
        db.add(row)
    else:
        action = AUDIT_ACTION_UPDATE
        before = {**ident, "value": row.value}
    row.value = value
    row.edited_by_user_id = actor_user_id
    row.edited_at = now
    await db.flush()
    await record_audit_event(
        db,
        actor_user_id=actor_user_id,
        action=action,
        entity_type=AUDIT_ENTITY_STANDBY_OVERRIDE,
        entity_id=row.id,
        before=before,
        after={**ident, "value": value},
        request=request,
    )
    await db.commit()
    return row


async def _ensure_config(db: AsyncSession, role: str) -> tuple[StandbySummaryConfig, bool]:
    if role not in STANDBY_ROLES:
        raise InvalidInputError("'category_role' must be 'infusion' or 'pneumatic'")
    cfg = await get_config(db, role)
    if cfg is not None:
        return cfg, False
    cfg = StandbySummaryConfig(category_role=role)
    db.add(cfg)
    await db.flush()
    return cfg, True


def _config_dict(cfg: StandbySummaryConfig) -> dict:
    return {
        "category_role": cfg.category_role,
        "category_id": str(cfg.category_id) if cfg.category_id else None,
        "chargers": cfg.chargers,
        "clamps": cfg.clamps,
        "baseline_set_at": cfg.baseline_set_at.isoformat() if cfg.baseline_set_at else None,
    }


async def set_baseline(
    db: AsyncSession,
    *,
    category_role: str,
    chargers: int,
    clamps: int,
    actor_user_id: uuid.UUID,
    request: Request | None,
) -> StandbySummaryConfig:
    """Stock at the pool NOW; later dispatch/receipt checks move it from here."""
    cfg, created = await _ensure_config(db, category_role)
    before = None if created else _config_dict(cfg)
    cfg.chargers = chargers
    cfg.clamps = clamps
    cfg.baseline_set_at = datetime.now(timezone.utc)
    cfg.baseline_set_by_user_id = actor_user_id
    await db.flush()
    await record_audit_event(
        db,
        actor_user_id=actor_user_id,
        action=AUDIT_ACTION_CREATE if created else AUDIT_ACTION_UPDATE,
        entity_type=AUDIT_ENTITY_STANDBY_CONFIG,
        entity_id=cfg.id,
        before=before,
        after=_config_dict(cfg),
        request=request,
    )
    await db.commit()
    return cfg


async def set_category(
    db: AsyncSession,
    *,
    category_role: str,
    category_id: uuid.UUID | None,
    actor_user_id: uuid.UUID,
    request: Request | None,
) -> StandbySummaryConfig:
    if category_id is not None and await db.get(EquipmentCategory, category_id) is None:
        raise ResourceNotFoundError("Category not found")
    cfg, created = await _ensure_config(db, category_role)
    before = None if created else _config_dict(cfg)
    cfg.category_id = category_id
    await db.flush()
    await record_audit_event(
        db,
        actor_user_id=actor_user_id,
        action=AUDIT_ACTION_CREATE if created else AUDIT_ACTION_UPDATE,
        entity_type=AUDIT_ENTITY_STANDBY_CONFIG,
        entity_id=cfg.id,
        before=before,
        after=_config_dict(cfg),
        request=request,
    )
    await db.commit()
    return cfg
