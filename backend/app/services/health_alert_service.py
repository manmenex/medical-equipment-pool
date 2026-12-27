"""Admin system-health banner (in-app only; nothing is sent anywhere).

Only checks that can be computed reliably from inside the app container:
legacy sheet sync staleness, the sync review queue, and the D29 HN listener
startup result. What only the host can see (disk space, backup age, Tailscale) comes
from host.json, written every minute by the host's update agent into the folder that is
mounted read-only here (deployment/local-staging/lib/HostWatch.ps1).
"""
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import export_hn
from app.core.config import settings
from app.crud.client_operation import reviewable_clause
from app.models.client_operation import ClientOperation
from app.services import sync_service
from app.models.system_heartbeat import (
    HEARTBEAT_LEGACY_SHEET_SYNC,
    HEARTBEAT_RESTORE_DRILL_FAIL,
    HEARTBEAT_RESTORE_DRILL_PASS,
    SystemHeartbeat,
)

SYNC_STALE_AFTER = timedelta(minutes=15)
RESTORE_DRILL_STALE_AFTER = timedelta(days=40)
HOST_WATCH_STALE_AFTER = timedelta(minutes=15)
# Backups run hourly; Drive retries on the next run.
BACKUP_STALE_AFTER = timedelta(hours=3)
UPLOAD_STALE_AFTER = timedelta(hours=6)
RESTART_SHOWN_FOR = timedelta(hours=24)
DISK_LOW_BYTES = 15 * 1024**3
DISK_CRITICAL_BYTES = 5 * 1024**3
MAX_HOST_JSON_BYTES = 16 * 1024
_TRUE = {"1", "true", "yes", "on"}


async def record_heartbeat(db: AsyncSession, key: str, now: datetime | None = None) -> None:
    now = now or datetime.now(timezone.utc)
    row = await db.get(SystemHeartbeat, key)
    if row is None:
        db.add(SystemHeartbeat(key=key, beat_at=now))
    else:
        row.beat_at = now
    await db.commit()


async def record_restore_drill(db: AsyncSession, status: str, now: datetime | None = None) -> None:
    """pass: clear the failure alert and stamp the last pass. fail: raise the alert."""
    now = now or datetime.now(timezone.utc)
    if status == "pass":
        failed = await db.get(SystemHeartbeat, HEARTBEAT_RESTORE_DRILL_FAIL)
        if failed is not None:
            await db.delete(failed)
        await record_heartbeat(db, HEARTBEAT_RESTORE_DRILL_PASS, now)
    elif status == "fail":
        await record_heartbeat(db, HEARTBEAT_RESTORE_DRILL_FAIL, now)
    else:
        raise ValueError(f"unknown status {status!r}")


def _alert(code: str, severity: str, message_th: str, since: datetime | None) -> dict:
    return {"code": code, "severity": severity, "message_th": message_th, "since": since}


def _when(value) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        t = datetime.fromisoformat(value)
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def _hours(delta: timedelta) -> int:
    return int(delta.total_seconds() // 3600)


def host_alerts(now: datetime, control_dir: str | None = None) -> list[dict]:
    """Alerts from host.json. No file (agent not installed or older): no alerts."""
    path = Path(control_dir if control_dir is not None else settings.UPDATE_CONTROL_DIR) / "host.json"
    try:
        if path.stat().st_size > MAX_HOST_JSON_BYTES:
            return []
        h = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return []
    if not isinstance(h, dict):
        return []
    checked = _when(h.get("checked_at"))
    if checked is None:
        return []
    if now - checked > HOST_WATCH_STALE_AFTER:
        # The other values are old: say only that.
        return [_alert(
            "host_watch_stale", "warning",
            "ตัวเฝ้าระวังบนเครื่องเซิร์ฟเวอร์หยุดทำงาน ตรวจงาน \"MEP Update Agent\" ใน Task Scheduler", checked,
        )]
    alerts: list[dict] = []
    free = h.get("disk_free_bytes")
    if isinstance(free, int) and not isinstance(free, bool) and free < DISK_LOW_BYTES:
        critical = free < DISK_CRITICAL_BYTES
        alerts.append(_alert(
            "disk_low", "error" if critical else "warning",
            f"พื้นที่ดิสก์ของเครื่องเซิร์ฟเวอร์เหลือ {free / 1024**3:.1f} GB"
            + (" ระบบอาจหยุดทำงาน ต้องเพิ่มพื้นที่ทันที" if critical else " ควรเพิ่มพื้นที่"),
            None,
        ))
    backup = _when(h.get("last_backup_at"))
    if backup is None:
        alerts.append(_alert("backup_missing", "high", "ไม่พบไฟล์สำรองข้อมูลบนเครื่องเซิร์ฟเวอร์", None))
    elif now - backup > BACKUP_STALE_AFTER:
        alerts.append(_alert(
            "backup_stale", "high", f"ไม่มีการสำรองข้อมูลมา {_hours(now - backup)} ชั่วโมงแล้ว", backup,
        ))
    upload = _when(h.get("last_upload_at"))  # None: Drive was never used on this host
    if upload is not None and now - upload > UPLOAD_STALE_AFTER:
        alerts.append(_alert(
            "drive_upload_stale", "warning",
            f"ไฟล์สำรองไม่ได้ส่งขึ้น Google Drive มา {_hours(now - upload)} ชั่วโมงแล้ว", upload,
        ))
    if h.get("tailscale") == "offline":
        alerts.append(_alert(
            "tailscale_offline", "error",
            "Tailscale บนเครื่องเซิร์ฟเวอร์ไม่เชื่อมต่อ ลิงก์จากภายนอกอาจใช้ไม่ได้", None,
        ))
    restarted, at = h.get("last_restarted"), _when(h.get("last_restart_at"))
    if restarted in ("backend", "frontend") and at is not None and now - at < RESTART_SHOWN_FOR:
        alerts.append(_alert(
            "container_restarted", "warning", f"ระบบรีสตาร์ต {restarted} ที่ค้างให้อัตโนมัติ", at,
        ))
    if restarted == "docker" and at is not None and now - at < RESTART_SHOWN_FOR:
        alerts.append(_alert(
            "docker_restarted", "warning", "Docker บนเครื่องเซิร์ฟเวอร์ค้าง ระบบสั่งรีสตาร์ตให้แล้ว ดูผลใน host-watch.log", at,
        ))
    return alerts


async def compute_alerts(db: AsyncSession, now: datetime | None = None, env=None) -> list[dict]:
    now = now or datetime.now(timezone.utc)
    env = os.environ if env is None else env
    alerts: list[dict] = []

    # a. legacy sheet sync stale (only while it is enabled)
    if str(env.get("LEGACY_SHEET_SYNC_ENABLED", "")).strip().lower() in _TRUE:
        row = await db.get(SystemHeartbeat, HEARTBEAT_LEGACY_SHEET_SYNC)
        if row is None:
            alerts.append(_alert("sync_stale", "warning", "ซิงก์ชีตเดิมยังไม่เคยรันสำเร็จ", None))
        elif now - row.beat_at > SYNC_STALE_AFTER:
            mins = int((now - row.beat_at).total_seconds() // 60)
            alerts.append(_alert("sync_stale", "warning", f"ซิงก์ชีตเดิมหยุดทำงานแล้ว {mins} นาที", row.beat_at))

    # c. sync review queue (conflict, or pending past its 48 h window; resolved/dismissed excluded)
    count, oldest = (await db.execute(
        select(func.count(), func.min(ClientOperation.first_seen_at)).where(
            reviewable_clause(now - sync_service.DEPENDENCY_WINDOW)
        )
    )).one()
    if count:
        alerts.append(_alert("sync_review_queue", "warning", f"มีรายการซิงก์รอตรวจสอบ {count} รายการ", oldest))

    # d. D29 HN export listener refused at startup
    startup = export_hn.last_startup_result()
    if startup is not None and not startup[0].enabled and str(env.get("EXPORT_HN_PORT", "")).strip():
        alerts.append(_alert(
            "hn_listener_disabled", "error",
            "ช่องทางส่งออก HN ถูกปิดเพราะตั้งค่าไม่ถูกต้อง", startup[1],
        ))

    # e. monthly restore drill failed 5 times this month (row raised by the host script)
    failed = await db.get(SystemHeartbeat, HEARTBEAT_RESTORE_DRILL_FAIL)
    if failed is not None:
        alerts.append(_alert(
            "restore_drill_failed", "high",
            "ระบบทดสอบกู้คืนรายเดือนมีปัญหา: ไม่ผ่านครบ 5 ครั้ง (แจ้งเตือนจะหายเมื่อทดสอบผ่าน) ตรวจไฟล์ logs\\restore-drill",
            failed.beat_at,
        ))
    # f. last PASS older than 40 days (only once a PASS has ever been recorded)
    passed = await db.get(SystemHeartbeat, HEARTBEAT_RESTORE_DRILL_PASS)
    if passed is not None and failed is None and now - passed.beat_at > RESTORE_DRILL_STALE_AFTER:
        days = (now - passed.beat_at).days
        alerts.append(_alert(
            "restore_drill_stale", "high",
            f"ไม่มีผลทดสอบกู้คืนที่ผ่านมา {days} วันแล้ว ตรวจไฟล์ logs\\restore-drill", passed.beat_at,
        ))
    # g. what the host agent sees (disk, backups, Drive, Tailscale)
    alerts.extend(host_alerts(now))
    return alerts
