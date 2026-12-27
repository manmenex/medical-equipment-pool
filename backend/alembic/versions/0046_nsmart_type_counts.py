"""N Smart per-type loan counts snapshot (D35)

Revision ID: 0046_nsmart_type_counts
Revises: 0045_keyed_status
Create Date: 2026-12-02

- `nsmart_type_counts` (equipment_type PK; reported_by_key_id FK ->
  export_api_keys RESTRICT): 1 new foreign key.

Dialect-gated like 0002-0045 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0046_nsmart_type_counts"
down_revision: Union[str, None] = "0045_keyed_status"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(
        sa.text(
            "CREATE TABLE IF NOT EXISTS nsmart_type_counts ("
            "equipment_type VARCHAR(100) PRIMARY KEY, total INTEGER NOT NULL, "
            "available INTEGER NOT NULL, lent INTEGER NOT NULL, reported_at TIMESTAMPTZ NOT NULL, "
            "reported_by_key_id UUID REFERENCES export_api_keys(id) ON DELETE RESTRICT)"
        )
    )


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP TABLE IF EXISTS nsmart_type_counts"))
