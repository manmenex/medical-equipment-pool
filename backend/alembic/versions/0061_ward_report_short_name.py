"""Ward short name for the printed dispatch/receipt forms (D66)

Revision ID: 0061_ward_report_short_name
Revises: 0060_pmcal_reschedules
Create Date: 2026-12-22

- `wards.report_short_name`: optional, set by an administrator; printed only
  when the full ward name does not fit the form's Ward column.

Dialect-gated like 0002-0060 (SQLite test DBs are built from the models).
IF NOT EXISTS: a fresh install's 0001 already creates the column from the models.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0061_ward_report_short_name"
down_revision: Union[str, None] = "0060_pmcal_reschedules"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("ALTER TABLE wards ADD COLUMN IF NOT EXISTS report_short_name VARCHAR(20)"))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("ALTER TABLE wards DROP COLUMN IF EXISTS report_short_name"))
