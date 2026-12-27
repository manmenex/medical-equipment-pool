"""users.session_version (D46: revoke every session of a user)

Revision ID: 0053_user_session_version
Revises: 0052_standby_overrides_per_user
Create Date: 2026-12-14

`users.session_version` (INTEGER NOT NULL DEFAULT 0) is embedded as the `sv`
claim in access/refresh tokens; bumping it revokes all of a user's sessions.
Existing rows and pre-D46 tokens (no claim) are version 0, so nobody is signed
out by the deploy.

Dialect-gated like 0002-0052 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0053_user_session_version"
down_revision: Union[str, None] = "0052_standby_overrides_per_user"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_ADD_COLUMN = "ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0"
_DROP_COLUMN = "ALTER TABLE users DROP COLUMN IF EXISTS session_version"


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text(_ADD_COLUMN))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text(_DROP_COLUMN))
