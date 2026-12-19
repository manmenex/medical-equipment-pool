"""Index borrow_transactions.returned_at (Monitor receipt tab speed)

Revision ID: 0051_returned_at_index
Revises: 0050_nsmart_mismatches
Create Date: 2026-12-07

The Monitor receipt tab filters and orders by `returned_at`, which had no
index (only `borrowed_at` did): a 30-day receipt window scanned and sorted the
whole table (~2.3 s on 60k rows, ~70 ms with the index).

Dialect-gated like 0002-0050 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0051_returned_at_index"
down_revision: Union[str, None] = "0050_nsmart_mismatches"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_borrow_transactions_returned_at ON borrow_transactions (returned_at)"))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP INDEX IF EXISTS ix_borrow_transactions_returned_at"))
