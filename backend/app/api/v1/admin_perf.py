from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.api.v1.deps import ADMINISTRATOR_ONLY_ROLES, require_roles
from app.core.config import settings
from app.core.perf import WINDOW, perf_stats

router = APIRouter(prefix="/admin", tags=["admin"])


class RoutePerf(BaseModel):
    method: str
    route: str
    count: int
    p50_ms: float
    p95_ms: float
    max_ms: float
    db_queries_avg: float
    db_ms_avg: float


class PerfReport(BaseModel):
    window: int
    slow_threshold_ms: int
    started_at: float
    routes: list[RoutePerf]


@router.get("/perf", response_model=PerfReport)
async def get_perf(_user=Depends(require_roles(*ADMINISTRATOR_ONLY_ROLES))):
    """In-memory rolling request timing per route template (this process only)."""
    return PerfReport(
        window=WINDOW,
        slow_threshold_ms=settings.SLOW_REQUEST_THRESHOLD_MS,
        started_at=perf_stats.started_at,
        routes=perf_stats.snapshot(),
    )
