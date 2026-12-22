"""D55 (PM/CAL PR1): read side of the hospital-wide register."""
import uuid
from datetime import datetime

from pydantic import BaseModel


class NsmartDeviceOut(BaseModel):
    id: uuid.UUID
    bcm_code: str
    item_no: str | None
    equipment_name: str | None
    equipment_type: str | None
    brand: str | None
    model: str | None
    serial_number: str | None
    department: str | None
    nsmart_status: str | None
    synced_at: datetime
    missing_since: datetime | None
    # Linked Pool device (same BCM Code, equipment_source = pool); never demo/loan.
    pool_equipment_id: uuid.UUID | None


class NsmartDevicePage(BaseModel):
    items: list[NsmartDeviceOut]
    total: int
    last_synced_at: datetime | None
