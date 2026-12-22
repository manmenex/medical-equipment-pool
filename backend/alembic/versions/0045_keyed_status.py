"""Keying status report-back: keyed_status table and keying_report key scope (D34)

Revision ID: 0045_keyed_status
Revises: 0044_app_settings
Create Date: 2026-12-02

- `export_api_keys.scope_keying_report` BOOLEAN NOT NULL DEFAULT false.
- `keyed_status` (event_id PK/FK -> export_events.event_id RESTRICT,
  reported_by_key_id FK -> export_api_keys RESTRICT): 2 new foreign keys.

Dialect-gated like 0002-0044 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0045_keyed_status"
down_revision: Union[str, None] = "0044_app_settings"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(
        sa.text("ALTER TABLE export_api_keys ADD COLUMN IF NOT EXISTS scope_keying_report BOOLEAN NOT NULL DEFAULT false")
    )
    op.execute(
        sa.text(
            "CREATE TABLE IF NOT EXISTS keyed_status ("
            "event_id UUID PRIMARY KEY REFERENCES export_events(event_id) ON DELETE RESTRICT, "
            "status VARCHAR(10) NOT NULL, nsmart_ref VARCHAR(64), keyed_at TIMESTAMPTZ NOT NULL, "
            "message VARCHAR(200), "
            "reported_by_key_id UUID REFERENCES export_api_keys(id) ON DELETE RESTRICT, "
            "updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), "
            "CONSTRAINT ck_keyed_status_status CHECK (status IN ('keyed', 'failed', 'manual', 'skipped')))"
        )
    )


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP TABLE IF EXISTS keyed_status"))
    op.execute(sa.text("ALTER TABLE export_api_keys DROP COLUMN IF EXISTS scope_keying_report"))
