"""D45: admin-only "อัพเดทระบบ".

The app never runs host commands and never calls GitHub. It only writes
`requests/request.json` into the folder shared with the host update agent and reads the
agent's files (`available.json`, `status.json`, `update.log`). The agent owns
those three files; it treats the request as untrusted and re-validates it.
"""

import json
import os
import re
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import ADMINISTRATOR_ONLY_ROLES, require_roles
from app.core.audit import AUDIT_ACTION_SYSTEM_UPDATE_REQUEST, AUDIT_ENTITY_SYSTEM_UPDATE, record_audit_event
from app.core.config import settings
from app.core.exceptions import ConflictError, InvalidInputError, UpdateControlUnavailableError
from app.db.session import get_db

router = APIRouter(prefix="/admin/update", tags=["admin"])

SHA_RE = re.compile(r"^[0-9a-f]{40}$")
ACTIVE_STATES = {"queued", "running"}
LOG_TAIL_LINES = 100
LOG_TAIL_BYTES = 64 * 1024
MAX_JSON_BYTES = 16 * 1024
# Defence in depth: the agent already scrubs; scrub again before display.
_SECRET_RE = re.compile(
    r"(?i)(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|bearer\s+\S+"
    r"|(?:password|passwd|secret|token|api[_-]?key)\s*[=:]\s*\S+|://[^\s:/@]+:[^\s@]+@)"
)


def _control_dir() -> Path:
    d = Path(settings.UPDATE_CONTROL_DIR)
    if not d.is_dir() or not os.access(d, os.R_OK):
        raise UpdateControlUnavailableError(
            "ยังไม่ได้ตั้งค่าโฟลเดอร์อัพเดท (update-control) บนเครื่องโฮสต์ / update control folder is not available"
        )
    return d


def _read_json(path: Path) -> dict | None:
    try:
        if path.stat().st_size > MAX_JSON_BYTES:
            return None
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _sha_or_none(v) -> str | None:
    return v if isinstance(v, str) and SHA_RE.match(v) else None


def _str_or_none(v, limit: int = 500) -> str | None:
    return _SECRET_RE.sub("***", v)[:limit] if isinstance(v, str) else None


def _log_tail(path: Path) -> list[str]:
    try:
        with path.open("rb") as f:
            f.seek(0, os.SEEK_END)
            size = f.tell()
            f.seek(max(0, size - LOG_TAIL_BYTES))
            raw = f.read()
    except OSError:
        return []
    lines = raw.decode("utf-8", errors="replace").splitlines()[-LOG_TAIL_LINES:]
    return [_SECRET_RE.sub("***", ln)[:400] for ln in lines]


def running_version() -> str:
    return os.environ.get("APP_VERSION", "").strip().lower() or "dev"


class AvailableOut(BaseModel):
    sha: str | None
    checked_at: str | None


class StatusOut(BaseModel):
    state: str
    sha: str | None
    started_at: str | None
    finished_at: str | None
    message: str | None


class UpdateStatusOut(BaseModel):
    running_version: str
    available: AvailableOut | None
    status: StatusOut
    request_pending: bool
    log: list[str]


def _load(d: Path) -> UpdateStatusOut:
    av = _read_json(d / "available.json")
    st = _read_json(d / "status.json") or {}
    state = st.get("state")
    if state not in {"idle", "queued", "running", "succeeded", "failed"}:
        state = "idle"
    pending = (d / "requests" / "request.json").is_file()
    if pending and state not in ACTIVE_STATES:
        state = "queued"  # request written, the agent has not picked it up yet
    return UpdateStatusOut(
        running_version=running_version(),
        available=AvailableOut(sha=_sha_or_none(av.get("sha")), checked_at=_str_or_none(av.get("checked_at"), 64))
        if av
        else None,
        status=StatusOut(
            state=state,
            sha=_sha_or_none(st.get("sha")),
            started_at=_str_or_none(st.get("started_at"), 64),
            finished_at=_str_or_none(st.get("finished_at"), 64),
            message=_str_or_none(st.get("message")),
        ),
        request_pending=pending,
        log=_log_tail(d / "update.log"),
    )


@router.get("", response_model=UpdateStatusOut)
async def get_update_status(_user=Depends(require_roles(*ADMINISTRATOR_ONLY_ROLES))):
    return _load(_control_dir())


class UpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sha: str

    @field_validator("sha")
    @classmethod
    def _sha(cls, v: str) -> str:
        v = v.strip().lower()
        if not SHA_RE.match(v):
            raise ValueError("sha must be a full 40-character hex commit id")
        return v


def _atomic_write(path: Path, payload: dict) -> None:
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".request-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


@router.post("", response_model=UpdateStatusOut, status_code=202)
async def request_update(
    payload: UpdateRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor=Depends(require_roles(*ADMINISTRATOR_ONLY_ROLES)),
):
    d = _control_dir()
    requests_dir = d / "requests"
    if not requests_dir.is_dir():
        raise UpdateControlUnavailableError("ไม่พบโฟลเดอร์ requests ของตัวช่วยอัพเดท / update requests folder is not available")
    current = _load(d)
    if current.available is None or current.available.sha != payload.sha:
        raise InvalidInputError("เวอร์ชันที่ขอไม่ตรงกับเวอร์ชันล่าสุดที่พร้อมอัพเดท / requested version is not the available version")
    if payload.sha == current.running_version:
        raise InvalidInputError("ระบบเป็นเวอร์ชันนี้อยู่แล้ว / already running this version")
    if current.status.state in ACTIVE_STATES or current.request_pending:
        raise ConflictError("มีการอัพเดทที่รออยู่หรือกำลังทำงาน / an update is already queued or running")
    body = {
        "sha": payload.sha,
        "requested_by_user_id": str(actor.id),
        "requested_at": datetime.now(timezone.utc).isoformat(),
    }
    try:
        _atomic_write(requests_dir / "request.json", body)
    except OSError as exc:
        raise UpdateControlUnavailableError("เขียนคำขอลงโฟลเดอร์อัพเดทไม่ได้ / cannot write the update request") from exc
    await record_audit_event(
        db,
        actor_user_id=actor.id,
        action=AUDIT_ACTION_SYSTEM_UPDATE_REQUEST,
        entity_type=AUDIT_ENTITY_SYSTEM_UPDATE,
        entity_id=None,
        after={"sha": payload.sha},
        request=request,
    )
    await db.commit()
    return _load(d)
