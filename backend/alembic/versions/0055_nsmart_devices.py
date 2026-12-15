"""nsmart_devices + export_api_keys.scope_nsmart_sync (D52/D55, PM/CAL PR1)

Revision ID: 0055_nsmart_devices
Revises: 0054_user_passkeys
Create Date: 2026-12-14

Hospital-wide equipment register synced from N Smart by the connector worker,
keyed by lower(trim(bcm_code)). No foreign key (the FK-policy test pins the FK
set; see 0050). Holds no patient data.

Dialect-gated like 0002-0054 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0055_nsmart_devices"
down_revision: Union[str, None] = "0054_user_passkeys"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text(
        "ALTER TABLE export_api_keys ADD COLUMN IF NOT EXISTS scope_nsmart_sync BOOLEAN NOT NULL DEFAULT false"
    ))
    op.execute(sa.text(
        "CREATE TABLE IF NOT EXISTS nsmart_devices ("
        "id UUID PRIMARY KEY, bcm_key VARCHAR(100) NOT NULL, bcm_code VARCHAR(100) NOT NULL, "
        "item_no VARCHAR(64), equipment_name VARCHAR(255), equipment_type VARCHAR(255), "
        "brand VARCHAR(255), model VARCHAR(255), serial_number VARCHAR(255), department VARCHAR(255), "
        "nsmart_status VARCHAR(100), first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(), "
        "synced_at TIMESTAMPTZ NOT NULL, missing_since TIMESTAMPTZ)"
    ))
    op.execute(sa.text("CREATE UNIQUE INDEX IF NOT EXISTS ix_nsmart_devices_bcm_key ON nsmart_devices (bcm_key)"))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP TABLE IF EXISTS nsmart_devices"))
    op.execute(sa.text("ALTER TABLE export_api_keys DROP COLUMN IF EXISTS scope_nsmart_sync"))
