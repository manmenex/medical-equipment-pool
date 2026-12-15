"""N Smart loan status per Pool device (D61)

Revision ID: 0058_nsmart_loan_status
Revises: 0057_nsmart_pmcal_year
Create Date: 2026-12-15

- `nsmart_loan_status`: latest snapshot per equipment (unique equipment_id). No
  foreign key (display data; the FK-policy test pins the FK set, see 0050).

Dialect-gated like 0002-0057 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0058_nsmart_loan_status"
down_revision: Union[str, None] = "0057_nsmart_pmcal_year"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text(
        "CREATE TABLE IF NOT EXISTS nsmart_loan_status ("
        "id UUID PRIMARY KEY, equipment_id UUID NOT NULL, bcm_code VARCHAR(100) NOT NULL, "
        "state VARCHAR(10) NOT NULL, slip_no VARCHAR(64), department VARCHAR(100), "
        "read_at TIMESTAMPTZ NOT NULL, received_at TIMESTAMPTZ NOT NULL DEFAULT now(), "
        "CONSTRAINT ck_nsmart_loan_status_state CHECK (state IN ('borrowed', 'returned')))"
    ))
    op.execute(sa.text(
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_nsmart_loan_status_equipment_id ON nsmart_loan_status (equipment_id)"
    ))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP TABLE IF EXISTS nsmart_loan_status"))
