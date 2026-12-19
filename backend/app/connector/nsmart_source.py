"""Where the connector reads N Smart.

``NsmartSource`` is the contract the runner uses; it yields plain dicts in the
shape of ``app.schemas.export.NsmartDeviceIn`` / ``app.schemas.nsmart_sync.
PmcalJobIn`` (ISO dates, no extra fields). ``HtmlNsmartSource`` will hold the
N Smart login and page parsing ported from the legacy NsmartPMCAL tool; until
that source is ported it refuses to run instead of guessing at N Smart pages.
"""
from collections.abc import Iterator
from typing import Protocol


class NsmartError(RuntimeError):
    """N Smart unreachable, login refused or a page changed. Fixed text only."""


class NsmartSource(Protocol):
    year: int  # PM/CAL plan year read by iter_pmcal

    def login(self) -> None: ...
    def iter_devices(self) -> Iterator[dict]: ...
    def iter_pmcal(self, kind: str) -> Iterator[dict]: ...
    def form_options(self) -> dict[str, dict[str, list[str]]]: ...
    def close(self) -> None: ...
