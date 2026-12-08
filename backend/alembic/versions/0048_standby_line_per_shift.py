"""Standby LINE ward selection kept separately for Night and Day (D40)

Revision ID: 0048_standby_line_per_shift
Revises: 0047_receipt_ward
Create Date: 2026-12-06

Data only (no schema change). The shared `app_settings` row
`standby_line_excluded_ward_ids` is copied into the two per-cut-off rows
`standby_line_excluded_night` / `standby_line_excluded_day` (existing rows are kept)
and then removed. Edited counts (`standby_summary_overrides`) are already per date and
cut-off and are not touched.

Dialect-gated like 0002-0047 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0048_standby_line_per_shift"
down_revision: Union[str, None] = "0047_receipt_ward"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    for new_key in ("standby_line_excluded_night", "standby_line_excluded_day"):
        op.execute(sa.text(
            "INSERT INTO app_settings (key, value, updated_at, updated_by) "
            "SELECT :new_key, value, updated_at, updated_by FROM app_settings "
            "WHERE key = 'standby_line_excluded_ward_ids' ON CONFLICT (key) DO NOTHING"
        ).bindparams(new_key=new_key))
    op.execute(sa.text("DELETE FROM app_settings WHERE key = 'standby_line_excluded_ward_ids'"))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    # The former single list cannot hold two selections: keep the Night one.
    op.execute(sa.text(
        "INSERT INTO app_settings (key, value, updated_at, updated_by) "
        "SELECT 'standby_line_excluded_ward_ids', value, updated_at, updated_by FROM app_settings "
        "WHERE key = 'standby_line_excluded_night' ON CONFLICT (key) DO NOTHING"
    ))
    op.execute(sa.text("DELETE FROM app_settings WHERE key IN ('standby_line_excluded_night', 'standby_line_excluded_day')"))
