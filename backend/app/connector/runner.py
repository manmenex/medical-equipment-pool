"""One connector pass. Order: login -> devices -> PM -> CAL -> form options.

Rules (D52/D55):
* Every batch of one pass carries the same ``synced_at`` (= pass start).
* "full-sync-complete" is sent only for a part that was read to the end, so
  an interrupted pass never marks devices missing or removes PM/CAL lines.
* Whatever happens, a status report is sent per job; a failure keeps the data
  already in the system and shows the error to users.
"""
import logging
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from datetime import datetime, timezone

import httpx

from app.connector.mep_client import MepClient
from app.connector.nsmart_source import NsmartError, NsmartSource

logger = logging.getLogger("nsmart_connector")


def _chunks(items: Iterable[dict], size: int) -> Iterator[list[dict]]:
    buf: list[dict] = []
    for it in items:
        buf.append(it)
        if len(buf) >= size:
            yield buf
            buf = []
    if buf:
        yield buf


def _safe_error(e: Exception) -> str:
    # Never forward raw exception text (could hold a URL with credentials or page content).
    if isinstance(e, NsmartError):
        return str(e)[:500]
    if isinstance(e, httpx.HTTPStatusError):
        return f"ส่งข้อมูลเข้าระบบไม่สำเร็จ (HTTP {e.response.status_code})"
    if isinstance(e, httpx.HTTPError):
        return "ติดต่อระบบไม่ได้"
    return f"ผิดพลาด: {type(e).__name__}"


@dataclass
class PassReport:
    devices_ok: bool = False
    pmcal_ok: bool = False
    counts: dict[str, int] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)


def run_pass(source: NsmartSource, mep: MepClient, *, host: str, batch_size: int = 500,
             now=lambda: datetime.now(timezone.utc)) -> PassReport:
    rep = PassReport()
    started = now()
    try:
        source.login()
    except Exception as e:  # noqa: BLE001
        err = _safe_error(e)
        rep.errors.append(err)
        for job in ("devices", "pmcal"):
            _status(mep, job, False, started, now(), host, error=err)
        return rep

    # Devices
    try:
        n = 0
        for batch in _chunks(source.iter_devices(), batch_size):
            mep.push_devices(started, batch)
            n += len(batch)
        mep.complete_devices(started)
        rep.devices_ok, rep.counts["devices"] = True, n
        _status(mep, "devices", True, started, now(), host, counts={"devices": n})
    except Exception as e:  # noqa: BLE001
        rep.errors.append(_safe_error(e))
        _status(mep, "devices", False, started, now(), host, error=_safe_error(e))

    # PM, CAL, then options; each kind is pruned only if read completely.
    pm_started = now()
    done_kinds: list[str] = []
    errors: list[str] = []
    for kind in ("PM", "CAL"):
        try:
            n = 0
            for batch in _chunks(source.iter_pmcal(kind), batch_size):
                mep.push_pmcal(pm_started, batch)
                n += len(batch)
            rep.counts[kind] = n
            # Zero lines is never taken as "N Smart has none": an empty or
            # changed page must not prune the whole kind (review of PR 399).
            if n:
                done_kinds.append(kind)
        except Exception as e:  # noqa: BLE001
            errors.append(f"{kind}: {_safe_error(e)}")
    try:
        if done_kinds:
            mep.complete_pmcal(pm_started, done_kinds, source.year)
        for form, options in source.form_options().items():
            mep.put_form_options(form, options, pm_started)
    except Exception as e:  # noqa: BLE001
        errors.append(_safe_error(e))
    rep.pmcal_ok = not errors
    rep.errors += errors
    _status(mep, "pmcal", rep.pmcal_ok, pm_started, now(), host,
            counts={k: rep.counts[k] for k in done_kinds}, error="; ".join(errors)[:500] or None)
    return rep


def _status(mep: MepClient, job: str, ok: bool, started: datetime, finished: datetime, host: str,
            counts: dict | None = None, error: str | None = None) -> None:
    body = {"job": job, "ok": ok, "started_at": started.isoformat(), "finished_at": finished.isoformat(),
            "host": host, "counts": counts or None, "error": None if ok else (error or "ไม่ทราบสาเหตุ")}
    try:
        mep.report_status(body)
    except Exception as e:  # noqa: BLE001 -- the system itself is down; just log
        logger.warning("status report failed: %s", _safe_error(e))
