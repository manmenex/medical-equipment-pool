import uuid
from datetime import datetime

from sqlalchemy import Boolean, ForeignKey, Integer, String, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import JSON

from app.db.base import Base
from app.models.mixins import TimestampMixin, UTCDateTime, UUIDPKMixin

JSONType = JSONB().with_variant(JSON(), "sqlite")

# Roadmap PR10 (Role Model Consolidation, docs/archive/audits/03-hospital-equipment
# -pool-workflow-audit.md §10): the confirmed 3-role business model. This is
# the single canonical definition of a valid, assignable role name -- every
# other module (schemas, deps, seed, tests) imports these constants rather
# than repeating string literals, so there is exactly one place to change if
# the confirmed matrix is ever revisited.
ROLE_ADMINISTRATOR = "administrator"
ROLE_EQUIPMENT_POOL_STAFF = "equipment_pool_staff"
ROLE_READ_ONLY = "read_only"

ALL_ROLES = [ROLE_ADMINISTRATOR, ROLE_EQUIPMENT_POOL_STAFF, ROLE_READ_ONLY]

# Retired by Roadmap PR10's migration (0009_role_consolidation.py). These
# names must never be used for a new role assignment, a `require_roles(...)`
# check, or a seed/test user after that migration runs -- the migration
# deletes the corresponding `roles` rows entirely, so `get_role_by_name`
# will no longer resolve any of them. Kept here, named, only because the
# migration itself and historical test fixtures need to refer to the exact
# pre-PR10 values by name.
LEGACY_ROLE_ADMIN = "admin"
LEGACY_ROLE_BIOMEDICAL_ENGINEER = "biomedical_engineer"
LEGACY_ROLE_WARD_NURSE = "ward_nurse"
LEGACY_ROLE_TRANSPORT_STAFF = "transport_staff"
LEGACY_ROLE_VIEWER = "viewer"

ALL_LEGACY_ROLES = [
    LEGACY_ROLE_ADMIN,
    LEGACY_ROLE_BIOMEDICAL_ENGINEER,
    LEGACY_ROLE_WARD_NURSE,
    LEGACY_ROLE_TRANSPORT_STAFF,
    LEGACY_ROLE_VIEWER,
]

# Roadmap PR10 migration decision (docs/DECISION_LOG.md "Roadmap PR10"): the
# only two legacy roles with a confirmed, evidence-backed equivalent in the
# new 3-role model. biomedical_engineer/ward_nurse/transport_staff have no
# confirmed equivalent (docs/archive/audits/03-hospital-equipment-pool-workflow-audit.md
# §10's own note) and must never be auto-mapped -- see
# backend/alembic/versions/0009_role_consolidation.py.
SAFE_LEGACY_ROLE_MAPPING = {
    LEGACY_ROLE_ADMIN: ROLE_ADMINISTRATOR,
    LEGACY_ROLE_VIEWER: ROLE_READ_ONLY,
}


class Role(UUIDPKMixin, Base):
    __tablename__ = "roles"
    # Roadmap PR15B (docs/archive/design/PR15B_SCHEMA_HYGIENE_PLAN.md §6.4): explicit
    # name converges with migration 0014's `uq_roles_name` rename instead of
    # leaving `unique=True` produce PostgreSQL's unnamed `roles_name_key`.
    __table_args__ = (UniqueConstraint("name", name="uq_roles_name"),)

    name: Mapped[str] = mapped_column(String(50), nullable=False)
    permissions: Mapped[dict] = mapped_column(JSONType, default=dict)

    users: Mapped[list["User"]] = relationship(back_populates="role")


class User(UUIDPKMixin, TimestampMixin, Base):
    __tablename__ = "users"
    __table_args__ = (
        UniqueConstraint("employee_code", name="uq_users_employee_code"),
        UniqueConstraint("email", name="uq_users_email"),
    )

    employee_code: Mapped[str] = mapped_column(String(30), nullable=False)
    full_name: Mapped[str] = mapped_column(String(150), nullable=False)
    # Optional (Owner request 2026-11-29): staff without an email log in by
    # employee code. UNIQUE still holds; PostgreSQL allows many NULLs.
    email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(20))
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    # Personal UI theme (mode, colours, font); validated by
    # app.schemas.ui_preferences. NULL = app defaults. Not audited.
    ui_preferences: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("roles.id", ondelete="RESTRICT"), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # True whenever this account's current password was set by somebody
    # other than its owner: the Administrator bootstrap's one-time password,
    # and any password an Administrator sets through PATCH /users/{id}. The
    # owner cannot use the application until they replace it. Existing rows
    # migrate to False -- their passwords were chosen under the old rules,
    # and forcing every user to reset on deploy would be a change nobody
    # asked for. See app/services/auth_service.change_password.
    #
    # `server_default` is not decoration: 0001_initial builds a fresh install
    # with Base.metadata.create_all(), while migration 0023 adds this column
    # to a historical database with `DEFAULT FALSE`. Without the server
    # default here the two paths produce physically different columns -- one
    # with a catalog default and one without -- and 0023's convergence check
    # fails closed on exactly that. Mirrors equipment.version and the other
    # defaulted columns across app/models.
    must_change_password: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    # D46: bumped to revoke every existing session of this user at once (admin
    # "ออกจากระบบทุกเครื่อง", self revoke, password change/reset, deactivate).
    # Embedded as the `sv` claim in access and refresh tokens; a token whose `sv`
    # differs is rejected. Tokens issued before D46 have no claim = version 0.
    session_version: Mapped[int] = mapped_column(
        Integer, default=0, server_default=text("0"), nullable=False
    )
    # --- Login lockout (Owner decision: 5 failures, 10 minutes, per account)
    #
    # Stored in PostgreSQL, not Redis, deliberately. Redis is optional in
    # this deployment -- `GET /api/v1/ready` reports `redis: degraded` and
    # the application keeps serving -- so a lockout counter living only in
    # the cache would silently stop existing exactly when nobody is
    # watching. A security control that disappears without a trace is worse
    # than no control, because the absence is invisible.
    #
    # Counts consecutive failures. Reset to 0 by any successful
    # authentication, and by an Administrator setting a new password (they
    # are already resetting the credential; leaving the account locked would
    # just mean a second support call).
    failed_login_attempts: Mapped[int] = mapped_column(
        Integer, default=0, server_default=text("0"), nullable=False
    )
    # NULL means not locked. Compared against `now()` on every attempt, so a
    # lock expires on its own with nothing scheduled to clear it -- no job,
    # no cron, nothing that can fail silently and leave somebody locked out
    # through a shift.
    locked_until: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)

    last_login_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # Roadmap PR10 migration provenance (mirrors BorrowTransaction.
    # legacy_status's established pattern, Roadmap PR7): the exact legacy
    # role name (see ALL_LEGACY_ROLES) this user held immediately before
    # migration 0009_role_consolidation.py reassigned role_id to one of the
    # 3 new roles. Never fabricated, never backfilled for a user created
    # after that migration -- NULL for any such user. Read-only history;
    # no endpoint accepts or returns it as a live business value, and it is
    # never used for authorization. Exists solely so the migration's own
    # downgrade() can losslessly restore every user's pre-PR10 role,
    # including one migrated via 0009's manual ambiguous-role mapping.
    legacy_role_name: Mapped[str | None] = mapped_column(String(50), nullable=True)

    role: Mapped["Role"] = relationship(back_populates="users")
