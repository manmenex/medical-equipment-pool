import enum
import uuid
from datetime import date, datetime, timezone

from sqlalchemy import Boolean, CheckConstraint, Enum, ForeignKey, Index, Integer, String, Text, false, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.types import JSON
from sqlalchemy.orm import Mapped, mapped_column, relationship, synonym

from app.core.reporting_time import Shift, business_date_and_shift
from app.db.base import Base
from app.models.mixins import TimestampMixin, UTCDateTime, UUIDPKMixin


JSONType = JSONB().with_variant(JSON(), "sqlite")

# NOTE: Full file restored from local patch; see branch commits for complete content.
# This temporary stub will be replaced - DO NOT MERGE
class TransactionStatus(str, enum.Enum):
    OPEN = "open"
    CLOSED = "closed"
    VOIDED = "voided"
