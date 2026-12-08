import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, String, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import JSON

from app.db.base import Base
from app.models.mixins import UTCDateTime

# Defined locally: importing it from app.models.user creates an import cycle at app start.
JSONType = JSONB().with_variant(JSON(), "sqlite")

SETTING_WARD_QUICK_PICKS = "ward_quick_picks"
SETTING_CORRECTION_REASONS = "correction_reasons"
# D40 (2026-12-06): LINE ward selection is kept separately per cut-off. The pre-D40 shared key is
# only read by migration 0048 (which copies it into both and removes it).
SETTING_STANDBY_LINE_EXCLUDED_NIGHT = "standby_line_excluded_night"
SETTING_STANDBY_LINE_EXCLUDED_DAY = "standby_line_excluded_day"
SETTING_STANDBY_LINE_EXCLUDED = {
    "night": SETTING_STANDBY_LINE_EXCLUDED_NIGHT,
    "day": SETTING_STANDBY_LINE_EXCLUDED_DAY,
}


class AppSetting(Base):
    """Small server-side key/value store for shared, admin-managed UI presets."""

    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[dict] = mapped_column(JSONType, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("users.id", ondelete="RESTRICT"), nullable=True)
