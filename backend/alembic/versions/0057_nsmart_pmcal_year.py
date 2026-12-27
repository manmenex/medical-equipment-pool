"""nsmart_pmcal_jobs.pmcal_year: prune only the plan year that was read

Revision ID: 0057_nsmart_pmcal_year
Revises: 0056_nsmart_pmcal
Create Date: 2026-12-15

A full PM/CAL pass reads one N Smart plan year; the prune must not remove
lines of other years. Additive, nullable. Dialect-gated like 0002-0056.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0057_nsmart_pmcal_year"
down_revision: Union[str, None] = "0056_nsmart_pmcal"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("ALTER TABLE nsmart_pmcal_jobs ADD COLUMN IF NOT EXISTS pmcal_year INTEGER"))
    op.execute(sa.text(
        "CREATE INDEX IF NOT EXISTS ix_nsmart_pmcal_jobs_pmcal_year ON nsmart_pmcal_jobs (pmcal_year)"))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP INDEX IF EXISTS ix_nsmart_pmcal_jobs_pmcal_year"))
    op.execute(sa.text("ALTER TABLE nsmart_pmcal_jobs DROP COLUMN IF EXISTS pmcal_year"))
