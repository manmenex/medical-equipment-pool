"""Make users.email optional

Revision ID: 0043_user_email_optional
Revises: 0042_hn_recorded
Create Date: 2026-11-29

`users.email` becomes nullable. `uq_users_email` is kept: PostgreSQL treats
NULLs as distinct, so many users may have no email. Dialect-gated like
0002-0042 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0043_user_email_optional"
down_revision: Union[str, None] = "0042_hn_recorded"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("ALTER TABLE users ALTER COLUMN email DROP NOT NULL"))
    op.execute(sa.text("UPDATE users SET email = NULL WHERE btrim(email) = ''"))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    # Placeholder keeps NOT NULL + UNIQUE satisfiable for email-less users.
    op.execute(
        sa.text("UPDATE users SET email = employee_code || '@no-email.invalid' WHERE email IS NULL")
    )
    op.execute(sa.text("ALTER TABLE users ALTER COLUMN email SET NOT NULL"))
