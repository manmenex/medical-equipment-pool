"""HTTP client for this system's connector endpoints (X-API-Key)."""
from datetime import datetime

import httpx

MAX_BATCH = 2000


class MepClient:
    def __init__(self, base_url: str, api_key: str, *, transport: httpx.BaseTransport | None = None):
        self._http = httpx.Client(base_url=base_url, headers={"X-API-Key": api_key}, timeout=60,
                                  transport=transport)

    def close(self) -> None:
        self._http.close()

    def _send(self, method: str, path: str, body: dict) -> dict | None:
        r = self._http.request(method, path, json=body)
        r.raise_for_status()
        return r.json() if r.content else None

    def push_devices(self, synced_at: datetime, items: list[dict]) -> dict:
        return self._send("POST", "/export/nsmart-devices", {"synced_at": synced_at.isoformat(), "items": items})

    def complete_devices(self, started_at: datetime) -> dict:
        return self._send("POST", "/export/nsmart-devices/full-sync-complete", {"started_at": started_at.isoformat()})

    def push_pmcal(self, synced_at: datetime, items: list[dict]) -> dict:
        return self._send("POST", "/export/nsmart-pmcal", {"synced_at": synced_at.isoformat(), "items": items})

    def complete_pmcal(self, started_at: datetime, kinds: list[str], year: int) -> dict:
        return self._send("POST", "/export/nsmart-pmcal/full-sync-complete",
                          {"started_at": started_at.isoformat(), "kinds": kinds, "year": year})

    def put_form_options(self, form: str, options: dict, synced_at: datetime) -> None:
        self._send("PUT", "/export/nsmart-form-options",
                   {"form": form, "options": options, "synced_at": synced_at.isoformat()})

    def report_status(self, body: dict) -> None:
        self._send("POST", "/export/nsmart-sync-status", body)
