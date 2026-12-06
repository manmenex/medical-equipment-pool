"""N Smart vs MEP mismatch snapshot (D42)

Revision ID: 0050_nsmart_mismatches
Revises: 0048_standby_line_per_shift
Create Date: 2026-12-06

- `nsmart_mismatch_snapshot` (single row, id = 1) and `nsmart_mismatches` (one row
  per reported item). No foreign keys (display data; the FK count test is unchanged).

Dialect-gated like 0002-0049 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0050_nsmart_mismatches"
down_revision: Union[str, None] = "0048_standby_line_per_shift"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(
        sa.text(
            "CREATE TABLE IF NOT EXISTS nsmart_mismatch_snapshot ("
            "id INTEGER PRIMARY KEY, snapshot_at TIMESTAMPTZ NOT NULL, "
            "received_at TIMESTAMPTZ NOT NULL DEFAULT now(), item_count INTEGER NOT NULL)"
        )
    )
    op.execute(
        sa.text(
            "CREATE TABLE IF NOT EXISTS nsmart_mismatches ("
            "id UUID PRIMARY KEY, bcm_code VARCHAR(100) NOT NULL, kind VARCHAR(30) NOT NULL, "
            "nsmart_dept VARCHAR(100), nsmart_order VARCHAR(64), nsmart_borrowed_at VARCHAR(64), "
            "CONSTRAINT ck_nsmart_mismatches_kind CHECK (kind IN "
            "('nsmart_lent_mep_returned', 'mep_out_nsmart_not_lent', 'ward_differs')))"
        )
    )
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_nsmart_mismatches_bcm_code ON nsmart_mismatches (bcm_code)"))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP TABLE IF EXISTS nsmart_mismatches"))
    op.execute(sa.text("DROP TABLE IF EXISTS nsmart_mismatch_snapshot"))
