"""D55 (PM/CAL PR1): hospital-wide equipment register synced from N Smart.

N Smart is the system of record (D51). Rows are written only by the connector
worker through ``POST /export/nsmart-devices`` (``nsmart_sync`` key scope);
users never edit them. Keyed by BCM Code, compared as ``lower(trim())`` like
D42. A Pool device is linked at read time by the same key; demo/loan devices
(D14/D27) are never linked. No FK on purpose (display/sync data must never
block equipment changes; see the FK policy in 0050). Holds no patient data.
"""
from datetime import datetime

from sqlalchemy import String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.mixins import UTCDateTime, UUIDPKMixin


class NsmartDevice(UUIDPKMixin, Base):
    __tablename__ = "nsmart_devices"

    # lower(trim(bcm_code)); the unique upsert key.
    bcm_key: Mapped[str] = mapped_column(String(100), nullable=False, unique=True, index=True)
    bcm_code: Mapped[str] = mapped_column(String(100), nullable=False)
    item_no: Mapped[str | None] = mapped_column(String(64))
    equipment_name: Mapped[str | None] = mapped_column(String(255))
    equipment_type: Mapped[str | None] = mapped_column(String(255))
    brand: Mapped[str | None] = mapped_column(String(255))
    model: Mapped[str | None] = mapped_column(String(255))
    serial_number: Mapped[str | None] = mapped_column(String(255))
    department: Mapped[str | None] = mapped_column(String(255))
    nsmart_status: Mapped[str | None] = mapped_column(String(100))
    first_seen_at: Mapped[datetime] = mapped_column(UTCDateTime, server_default=func.now(), nullable=False)
    synced_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    # Set when a completed full sync did not include this device ("ไม่พบใน N Smart");
    # cleared as soon as the device is sent again. Never deleted.
    missing_since: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
