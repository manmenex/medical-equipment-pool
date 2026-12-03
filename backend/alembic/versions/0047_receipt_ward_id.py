"""Persist selected returning ward on receipt (receipt_ward_id).

Revision ID: 0047_receipt_ward_id
Revises: 0046_nsmart_type_counts
Create Date: 2026-12-03

Why
---
Export events for receipts previously always carried the *dispatch* ward
(``borrow_transactions.ward_id`` — the first receiving ward). Operators may
receive equipment from a different ward; the external N Smart keying tool
must key the return against the ward the operator selected at receipt time,
not the original dispatch ward.

This migration adds nullable ``receipt_ward_id`` (FK wards). Existing rows
stay NULL; export falls back to ``ward_id`` for those rows (backward
compatible). New receipts that supply a selected ward store it here.

Dialect-gated like 0002-0046 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0047_receipt_ward_id"
down_revision: Union[str, None] = "0046_nsmart_type_counts"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(
        sa.text(
            "ALTER TABLE borrow_transactions "
            "ADD COLUMN IF NOT EXISTS receipt_ward_id UUID "
            "REFERENCES wards(id) ON DELETE RESTRICT"
        )
    )
    op.execute(
        sa.text(
            "CREATE INDEX IF NOT EXISTS ix_borrow_transactions_receipt_ward_id "
            "ON borrow_transactions (receipt_ward_id)"
        )
    )


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP INDEX IF EXISTS ix_borrow_transactions_receipt_ward_id"))
    op.execute(sa.text("ALTER TABLE borrow_transactions DROP COLUMN IF EXISTS receipt_ward_id"))
