"""Document users.ui_preferences now also carries the per-user font choice

Revision ID: 0045_ui_preferences_font
Revises: 0044_app_settings
Create Date: 2026-12-02

users.ui_preferences (nullable JSON) already exists; the per-user device font
is stored under its "font" key. Idempotent column guard for databases that
predate the column; otherwise a no-op. Dialect-gated like 0002-0044.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0045_ui_preferences_font"
down_revision: Union[str, None] = "0044_app_settings"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("ALTER TABLE users ADD COLUMN IF NOT EXISTS ui_preferences JSONB"))


def downgrade() -> None:
    pass
