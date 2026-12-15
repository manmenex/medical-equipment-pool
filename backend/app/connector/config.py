"""Connector configuration, read from the environment (host ``.env``), never
from ``app.core.config.Settings`` so the web app is unaffected. Secrets (MEP
key, N Smart password) are never logged; error messages are fixed text."""
import os
from dataclasses import dataclass
from datetime import datetime, time, timedelta, timezone

BANGKOK = timezone(timedelta(hours=7), "Asia/Bangkok")
_TRUE = {"1", "true", "yes", "on"}


class ConnectorConfigError(RuntimeError):
    """Fixed-text configuration error (never carries a secret)."""


@dataclass(frozen=True)
class Schedule:
    days: frozenset[int]          # 0 = Monday
    start: time
    end: time
    interval_seconds: int

    def in_window(self, now: datetime) -> bool:
        local = now.astimezone(BANGKOK)
        return local.weekday() in self.days and self.start <= local.time() <= self.end


@dataclass(frozen=True)
class ConnectorConfig:
    enabled: bool
    mep_api_url: str
    mep_api_key: str
    nsmart_base_url: str
    nsmart_username: str
    nsmart_password: str
    schedule: Schedule
    host: str
    pmcal_year: int
    verify_tls: bool
    batch_size: int = 500

    def __repr__(self) -> str:  # never print secrets
        return f"ConnectorConfig(enabled={self.enabled}, mep_api_url={self.mep_api_url!r}, host={self.host!r})"


def _hhmm(text: str, name: str) -> time:
    try:
        h, m = text.split(":")
        return time(int(h), int(m))
    except Exception as e:  # noqa: BLE001
        raise ConnectorConfigError(f"{name} must be HH:MM") from e


def _days(text: str) -> frozenset[int]:
    """Weekdays (Mon=0): "0,1,2" or ranges "0-5", mixed allowed."""
    out: set[int] = set()
    for part in text.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-", 1)
            out.update(range(int(a), int(b) + 1))
        else:
            out.add(int(part))
    return frozenset(out)


def _base_url(text: str) -> str:
    """N Smart folder URL; a pasted login-page URL (".../index.php") is trimmed."""
    url = text.strip().rstrip("/")
    for tail in ("/index.php", "/default.php"):
        if url.lower().endswith(tail):
            url = url[: -len(tail)]
    return url.rstrip("/")


def load_config(env=os.environ) -> ConnectorConfig:
    def need(name: str) -> str:
        v = (env.get(name) or "").strip()
        if not v:
            raise ConnectorConfigError(f"{name} is not set")
        return v

    try:
        days = _days(env.get("NSMART_SYNC_DAYS") or "0-5")
        interval = int(env.get("NSMART_SYNC_INTERVAL_SECONDS", "3600"))
    except ValueError as e:
        raise ConnectorConfigError("NSMART_SYNC_DAYS / NSMART_SYNC_INTERVAL_SECONDS invalid") from e
    try:
        year = int(env.get("NSMART_PMCAL_YEAR") or datetime.now(BANGKOK).year)
    except ValueError as e:
        raise ConnectorConfigError("NSMART_PMCAL_YEAR invalid") from e
    if not days <= set(range(7)) or interval < 300 or not 2000 <= year <= 2100:
        raise ConnectorConfigError("NSMART_SYNC_DAYS must be 0-6; interval at least 300 seconds")
    return ConnectorConfig(
        enabled=(env.get("NSMART_CONNECTOR_ENABLED", "").strip().lower() in _TRUE),
        mep_api_url=need("MEP_API_URL").rstrip("/"),
        mep_api_key=need("MEP_NSMART_API_KEY"),
        nsmart_base_url=_base_url(need("NSMART_BASE_URL")),
        nsmart_username=need("NSMART_USERNAME"),
        nsmart_password=need("NSMART_PASSWORD"),
        schedule=Schedule(days, _hhmm(env.get("NSMART_SYNC_START", "08:00"), "NSMART_SYNC_START"),
                          _hhmm(env.get("NSMART_SYNC_END", "18:00"), "NSMART_SYNC_END"), interval),
        host=(env.get("NSMART_CONNECTOR_HOST") or os.uname().nodename)[:100],
        pmcal_year=year,
        # Default verify; the legacy tool ran with verification off. Set
        # NSMART_VERIFY_TLS=false only if N Smart's certificate fails.
        verify_tls=(env.get("NSMART_VERIFY_TLS", "true").strip().lower() in _TRUE),
    )
