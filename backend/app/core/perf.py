"""Per-request timing, DB query counters and rolling per-route stats.

Pure ASGI middleware (`PerfMiddleware`) that:
  * measures handler time up to the response start (time-to-first-byte, so
    long-lived streams such as SSE are not recorded as one huge request),
  * adds `Server-Timing: app;dur=<ms>` (plus `db;dur=<ms>` when queries ran),
  * logs a WARN for slow requests with method, route *template*, status and
    duration only -- never the raw path, query string, headers or body, so no
    identifier or patient data (HN) can reach the log,
  * keeps in-memory rolling stats per `METHOD route-template` (last N samples).

Stats are per process and reset on restart; with several workers each reports
only its own requests.
"""

import logging
import math
import threading
import time
from collections import deque
from contextvars import ContextVar
from dataclasses import dataclass

from sqlalchemy import event
from sqlalchemy.engine import Engine

from app.core.config import settings
from app.core.logging import safe_log

WINDOW = 500
MAX_ROUTE_KEYS = 500  # hard cap on distinct keys (templates are low-cardinality anyway)

perf_logger = logging.getLogger("app.perf")


@dataclass
class RequestDb:
    queries: int = 0
    ms: float = 0.0


_request_db: ContextVar[RequestDb | None] = ContextVar("perf_request_db", default=None)


@event.listens_for(Engine, "before_cursor_execute")
def _before_cursor_execute(conn, cursor, statement, parameters, context, executemany):
    if _request_db.get() is not None and context is not None:
        context._perf_t0 = time.perf_counter()


@event.listens_for(Engine, "after_cursor_execute")
def _after_cursor_execute(conn, cursor, statement, parameters, context, executemany):
    state = _request_db.get()
    t0 = getattr(context, "_perf_t0", None)
    if state is not None and t0 is not None:
        state.queries += 1
        state.ms += (time.perf_counter() - t0) * 1000


@dataclass
class _Sample:
    ms: float
    db_queries: int
    db_ms: float


def _percentile(sorted_vals: list[float], p: float) -> float:
    """Nearest-rank percentile of an ascending, non-empty list."""
    rank = math.ceil(p * len(sorted_vals))
    return sorted_vals[max(0, min(len(sorted_vals) - 1, rank - 1))]


class PerfStats:
    def __init__(self, window: int = WINDOW) -> None:
        self._window = window
        self._lock = threading.Lock()
        self._routes: dict[str, deque[_Sample]] = {}
        self.started_at = time.time()

    def record(self, method: str, route: str, ms: float, db_queries: int, db_ms: float) -> None:
        key = f"{method} {route}"
        with self._lock:
            buf = self._routes.get(key)
            if buf is None:
                if len(self._routes) >= MAX_ROUTE_KEYS:
                    return
                buf = self._routes[key] = deque(maxlen=self._window)
            buf.append(_Sample(ms, db_queries, db_ms))

    def reset(self) -> None:
        with self._lock:
            self._routes.clear()
            self.started_at = time.time()

    def snapshot(self) -> list[dict]:
        """One row per route, slowest (p95, then max) first."""
        with self._lock:
            items = [(k, list(v)) for k, v in self._routes.items()]
        rows = []
        for key, samples in items:
            method, route = key.split(" ", 1)
            vals = sorted(s.ms for s in samples)
            n = len(samples)
            rows.append(
                {
                    "method": method,
                    "route": route,
                    "count": n,
                    "p50_ms": round(_percentile(vals, 0.50), 1),
                    "p95_ms": round(_percentile(vals, 0.95), 1),
                    "max_ms": round(vals[-1], 1),
                    "db_queries_avg": round(sum(s.db_queries for s in samples) / n, 1),
                    "db_ms_avg": round(sum(s.db_ms for s in samples) / n, 1),
                }
            )
        rows.sort(key=lambda r: (r["p95_ms"], r["max_ms"]), reverse=True)
        return rows


perf_stats = PerfStats()


class PerfMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        start = time.perf_counter()
        db = RequestDb()
        token = _request_db.set(db)
        done = False

        def finish(status: int) -> float:
            nonlocal done
            ms = (time.perf_counter() - start) * 1000
            if done:
                return ms
            done = True

            def _emit() -> None:
                # Route template (e.g. "/api/v1/equipment/{equipment_id}"), set by
                # Starlette's router; unmatched requests get a fixed label so the
                # raw path never becomes a key or log field.
                route = getattr(scope.get("route"), "path", None) or "unmatched"
                method = scope.get("method", "?")
                perf_stats.record(method, route, ms, db.queries, db.ms)
                if ms >= settings.SLOW_REQUEST_THRESHOLD_MS:
                    perf_logger.warning(
                        "slow request",
                        extra={
                            "http_method": method,
                            "http_route": route,
                            "http_status": status,
                            "duration_ms": round(ms, 1),
                        },
                    )

            safe_log(_emit)
            return ms

        async def send_wrapper(message):
            if message["type"] == "http.response.start":
                ms = finish(message["status"])
                value = f"app;dur={ms:.1f}"
                if db.queries:
                    value += f", db;dur={db.ms:.1f}"
                message.setdefault("headers", []).append((b"server-timing", value.encode("ascii")))
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        except BaseException:
            finish(500)  # no-op if the response had already started
            raise
        finally:
            _request_db.reset(token)
