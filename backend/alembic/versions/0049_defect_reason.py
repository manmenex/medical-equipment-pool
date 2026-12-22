"""Defective reason on the receipt (D41)

Revision ID: 0049_defect_reason
Revises: 0048_standby_line_per_shift
Create Date: 2026-12-06

- `borrow_transactions.defect_reason` (nullable VARCHAR(500)): why the device
  was received as defective. NULL = usable receipt, older receipt, or an
  offline receipt queued before D41. An attribute of the atomic receipt; no
  new state.

Dialect-gated like 0002-0048 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0049_defect_reason"
down_revision: Union[str, None] = "0048_standby_line_per_shift"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("ALTER TABLE borrow_transactions ADD COLUMN IF NOT EXISTS defect_reason VARCHAR(500)"))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("ALTER TABLE borrow_transactions DROP COLUMN IF EXISTS defect_reason"))
