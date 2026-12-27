"""Standby count edits saved per user and per shift, persistent across dates (D43)

Revision ID: 0052_standby_overrides_per_user
Revises: 0051_returned_at_index
Create Date: 2026-12-07

Owner Governance 2026-12-07 (D43; docs/DECISION_LOG.md). The shared, per-date
`standby_summary_overrides` table is replaced by `standby_user_overrides`, unique
on `(user_id, cutoff, field_key)` (no date: a saved value persists until that user
edits or resets it).

Data: for each `(cutoff, field_key)` the most recently edited old override whose
`summary_date` is yesterday or later (Asia/Bangkok; the current business day -
older date-specific numbers are dropped so no stale count becomes permanent) is
copied to every active Administrator / Equipment Pool Staff user. The old table is
then dropped. Downgrade recreates the old (empty) table and drops the new one; the
per-user values are not converted back.

Dialect-gated like 0002-0051 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0052_standby_overrides_per_user"
down_revision: Union[str, None] = "0051_returned_at_index"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_CREATE_NEW = """
CREATE TABLE IF NOT EXISTS standby_user_overrides (
    id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    cutoff VARCHAR(5) NOT NULL,
    section VARCHAR(20) NOT NULL,
    field_key VARCHAR(120) NOT NULL,
    value INTEGER NOT NULL,
    edited_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (id),
    CONSTRAINT uq_standby_user_override_key UNIQUE (user_id, cutoff, field_key),
    CONSTRAINT ck_standby_user_override_cutoff CHECK (cutoff IN ('night', 'day')),
    CONSTRAINT ck_standby_user_override_value CHECK (value >= 0)
)
"""

_COPY = """
INSERT INTO standby_user_overrides (id, user_id, cutoff, section, field_key, value, edited_at)
SELECT gen_random_uuid(), u.id, o.cutoff, o.section, o.field_key, o.value, o.edited_at
FROM (
    SELECT DISTINCT ON (cutoff, field_key) cutoff, section, field_key, value, edited_at
    FROM standby_summary_overrides
    WHERE summary_date >= ((now() AT TIME ZONE 'Asia/Bangkok')::date - 1)
    ORDER BY cutoff, field_key, edited_at DESC, id
) o
CROSS JOIN (
    SELECT users.id FROM users JOIN roles ON roles.id = users.role_id
    WHERE users.is_active AND roles.name IN ('administrator', 'equipment_pool_staff')
) u
ON CONFLICT (user_id, cutoff, field_key) DO NOTHING
"""

_CREATE_OLD = """
CREATE TABLE IF NOT EXISTS standby_summary_overrides (
    id UUID NOT NULL,
    summary_date DATE NOT NULL,
    cutoff VARCHAR(5) NOT NULL,
    section VARCHAR(20) NOT NULL,
    field_key VARCHAR(120) NOT NULL,
    value INTEGER NOT NULL,
    edited_by_user_id UUID REFERENCES users (id) ON DELETE RESTRICT,
    edited_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (id),
    CONSTRAINT uq_standby_override_key UNIQUE (summary_date, cutoff, field_key),
    CONSTRAINT ck_standby_override_cutoff CHECK (cutoff IN ('night', 'day')),
    CONSTRAINT ck_standby_override_value CHECK (value >= 0)
)
"""


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text(_CREATE_NEW))
    op.execute(sa.text(_COPY))
    op.execute(sa.text("DROP TABLE IF EXISTS standby_summary_overrides"))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text(_CREATE_OLD))
    op.execute(sa.text("DROP TABLE IF EXISTS standby_user_overrides"))
