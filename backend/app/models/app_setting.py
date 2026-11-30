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
SETTING_STANDBY_LINE_EXCLUDED = "standby_line_excluded_ward_ids"


class AppSetting(Base):
    """Small server-side key/value store for shared, admin-managed UI presets."""

    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[dict] = mapped_column(JSONType, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("users.id", ondelete="RESTRICT"), nullable=True)
