"""Per-user Standby LINE text layouts (D62)

Revision ID: 0059_standby_line_layouts
Revises: 0058_nsmart_loan_status
Create Date: 2026-12-15

- `standby_line_layouts`: no foreign key on user_id (FK-count policy, see 0050/0058); one saved layout (JSONB item list) per (user, cut-off).
  No row = the D36 template.

Dialect-gated like 0002-0058 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0059_standby_line_layouts"
down_revision: Union[str, None] = "0058_nsmart_loan_status"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text(
        "CREATE TABLE IF NOT EXISTS standby_line_layouts ("
        "id UUID PRIMARY KEY, user_id UUID NOT NULL, "
        "cutoff VARCHAR(5) NOT NULL, layout JSONB NOT NULL, "
        "created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), "
        "CONSTRAINT uq_standby_line_layout_user_cutoff UNIQUE (user_id, cutoff), "
        "CONSTRAINT ck_standby_line_layout_cutoff CHECK (cutoff IN ('night', 'day')))"
    ))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP TABLE IF EXISTS standby_line_layouts"))
