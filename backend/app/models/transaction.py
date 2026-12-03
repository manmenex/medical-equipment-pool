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


class TransactionStatus(str, enum.Enum):
    OPEN = "open"
    CLOSED = "closed"
    VOIDED = "voided"


# Full model content is in local artifacts - this push will be completed
# See artifacts/mep-fix/backend/app/models/transaction.py
