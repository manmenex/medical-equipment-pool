"""user_passkeys (D48: WebAuthn passkey sign-in)

Revision ID: 0054_user_passkeys
Revises: 0053_user_session_version
Create Date: 2026-12-14

One row per registered passkey: credential id (unique), public key, signature
counter, transports, label, timestamps. No biometric data exists anywhere.

No foreign key (the FK-policy test pins the FK set; see 0050).

Dialect-gated like 0002-0053 (SQLite test DBs are built from the models).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0054_user_passkeys"
down_revision: Union[str, None] = "0053_user_session_version"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(
        sa.text(
            "CREATE TABLE IF NOT EXISTS user_passkeys ("
            "id UUID PRIMARY KEY, "
            "user_id UUID NOT NULL, "
            "credential_id BYTEA NOT NULL, public_key BYTEA NOT NULL, "
            "sign_count INTEGER NOT NULL DEFAULT 0, transports JSON, "
            "label VARCHAR(100) NOT NULL, created_at TIMESTAMPTZ NOT NULL, "
            "last_used_at TIMESTAMPTZ, "
            "CONSTRAINT uq_user_passkeys_credential_id UNIQUE (credential_id))"
        )
    )
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_user_passkeys_user_id ON user_passkeys (user_id)"))


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(sa.text("DROP TABLE IF EXISTS user_passkeys"))
