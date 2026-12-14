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
    def login(self) -> None: ...
    def iter_devices(self) -> Iterator[dict]: ...
    def iter_pmcal(self, kind: str) -> Iterator[dict]: ...
    def form_options(self) -> dict[str, dict[str, list[str]]]: ...
    def close(self) -> None: ...


class HtmlNsmartSource:
    PORT_PENDING = "N Smart page parsing not ported yet (needs the NsmartPMCAL source)"

    def __init__(self, base_url: str, username: str, password: str):
        self._base_url, self._username, self._password = base_url, username, password

    def login(self) -> None:
        raise NsmartError(self.PORT_PENDING)

    def iter_devices(self) -> Iterator[dict]:
        raise NsmartError(self.PORT_PENDING)

    def iter_pmcal(self, kind: str) -> Iterator[dict]:
        raise NsmartError(self.PORT_PENDING)

    def form_options(self) -> dict[str, dict[str, list[str]]]:
        raise NsmartError(self.PORT_PENDING)

    def close(self) -> None:
        pass
