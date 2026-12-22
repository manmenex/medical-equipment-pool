import uuid
from datetime import datetime

from sqlalchemy import LargeBinary, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import JSON

from app.db.base import Base
from app.models.mixins import UTCDateTime, UUIDPKMixin


class UserPasskey(UUIDPKMixin, Base):
    """D48: one WebAuthn credential of a user. Only the public key, credential
    id, counter, transports, a label and timestamps are stored -- never any
    biometric data (the device keeps the private key)."""

    __tablename__ = "user_passkeys"
    __table_args__ = (UniqueConstraint("credential_id", name="uq_user_passkeys_credential_id"),)

    # No foreign key (like 0050): the FK-policy test pins the schema's FK set.
    # Passkeys are deleted explicitly by the auth service when a user's sessions
    # are revoked / password reset / deactivated.
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    credential_id: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    public_key: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    sign_count: Mapped[int] = mapped_column(nullable=False, default=0)
    transports: Mapped[list | None] = mapped_column(JSON, nullable=True)
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    last_used_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
