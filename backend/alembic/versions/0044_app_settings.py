"""Generic app_settings key/value table

Revision ID: 0044_app_settings
Revises: 0043_user_email_optional
Create Date: 2026-11-29

Admin-managed shared UI presets (ward quick-pick chips, correction reason
chips). Dialect-gated like 0002-0043 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0044_app_settings"
down_revision: Union[str, None] = "0043_user_email_optional"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text(
        "CREATE TABLE IF NOT EXISTS app_settings ("
        "key VARCHAR(64) PRIMARY KEY, value JSONB NOT NULL, "
        "updated_at TIMESTAMPTZ NOT NULL, updated_by UUID REFERENCES users(id) ON DELETE RESTRICT)"
    ))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP TABLE IF EXISTS app_settings"))
