"""PM/CAL reschedules (D51/D52, PM/CAL PR4)

Revision ID: 0060_pmcal_reschedules
Revises: 0059_standby_line_layouts
Create Date: 2026-12-19

- `pmcal_reschedules`: this system's own reschedule history for a PM/CAL job,
  keyed by the mirror's job_key; latest non-cancelled row wins; never deleted.
  No foreign keys (FK-count policy, see 0050/0058).

Dialect-gated like 0002-0059 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0060_pmcal_reschedules"
down_revision: Union[str, None] = "0059_standby_line_layouts"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text(
        "CREATE TABLE IF NOT EXISTS pmcal_reschedules ("
        "id UUID PRIMARY KEY, job_key VARCHAR(200) NOT NULL, "
        "new_date DATE NOT NULL, new_time TIME, reason VARCHAR(20) NOT NULL, note TEXT, "
        "created_by UUID NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), "
        "cancelled_at TIMESTAMPTZ, cancelled_by UUID, "
        "CONSTRAINT ck_pmcal_reschedule_reason CHECK "
        "(reason IN ('vendor', 'bme', 'department', 'no_po', 'not_found', 'other')))"
    ))
    op.execute(sa.text(
        "CREATE INDEX IF NOT EXISTS ix_pmcal_reschedules_job_key_created "
        "ON pmcal_reschedules (job_key, created_at)"
    ))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP TABLE IF EXISTS pmcal_reschedules"))
