"""Returning ward recorded at receipt (D37)

Revision ID: 0047_receipt_ward
Revises: 0046_nsmart_type_counts
Create Date: 2026-12-06

- `borrow_transactions.receipt_ward_id` (nullable; FK -> wards RESTRICT):
  1 new foreign key. NULL = not recorded (consumers fall back to `ward_id`).
  Return-time fact only; not ward-to-ward transfer tracking.

Dialect-gated like 0002-0046 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0047_receipt_ward"
down_revision: Union[str, None] = "0046_nsmart_type_counts"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(
        sa.text(
            "ALTER TABLE borrow_transactions ADD COLUMN IF NOT EXISTS receipt_ward_id UUID "
            "REFERENCES wards(id) ON DELETE RESTRICT"
        )
    )
    op.execute(
        sa.text("CREATE INDEX IF NOT EXISTS ix_borrow_transactions_receipt_ward_id ON borrow_transactions (receipt_ward_id)")
    )


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP INDEX IF EXISTS ix_borrow_transactions_receipt_ward_id"))
    op.execute(sa.text("ALTER TABLE borrow_transactions DROP COLUMN IF EXISTS receipt_ward_id"))
