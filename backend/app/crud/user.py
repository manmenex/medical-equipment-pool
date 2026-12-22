import uuid

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import InvalidInputError
from app.core.security import hash_password
from app.models.transaction import BorrowTransaction
from app.models.user import Role, User
from app.services.password_policy import MAXIMUM_PASSWORD_BYTES
from app.utils.pagination import decode_alpha_cursor, encode_alpha_cursor

# Roadmap PR14A (Backend Audit 4.1): `data` only ever contains keys the
# client explicitly supplied (see UserUpdate/update_user's
# exclude_unset=True) -- a key mapped to None here means the client asked
# to clear that field. Both are `nullable=False` in the database
# (app.models.user.User) and must never be nulled by a PATCH. This only
# rejects an explicit null; blank/whitespace-only string validation for
# full_name is a separate concern left to a future focused PR.
REQUIRED_NON_NULL_FIELDS = frozenset({"full_name", "is_active"})


async def get_by_id(db: AsyncSession, user_id: uuid.UUID) -> User | None:
    result = await db.execute(select(User).where(User.id == user_id))
    return result.scalar_one_or_none()


async def get_by_identifier(db: AsyncSession, identifier: str) -> User | None:
    # Users without an email are reachable by employee code only; a NULL
    # email never matches the identifier.
    result = await db.execute(
        select(User).where((User.employee_code == identifier) | (User.email == identifier))
    )
    return result.scalar_one_or_none()


async def get_role_by_name(db: AsyncSession, name: str) -> Role | None:
    result = await db.execute(select(Role).where(Role.name == name))
    return result.scalar_one_or_none()


async def list_users(db: AsyncSession) -> list[User]:
    result = await db.execute(select(User).order_by(User.full_name))
    return list(result.scalars().all())


async def create(db: AsyncSession, *, data: dict, role_id: uuid.UUID) -> User:
    user = User(
        employee_code=data["employee_code"],
        full_name=data["full_name"],
        email=data.get("email"),
        phone=data.get("phone"),
        password_hash=hash_password(data["password"]),
        role_id=role_id,
    )
    db.add(user)
    await db.flush()
    return user


async def update(db: AsyncSession, user: User, *, data: dict, role_id: uuid.UUID | None = None) -> User:
    # Pass 1: validate every incoming field before any mutation occurs.
    for key in REQUIRED_NON_NULL_FIELDS:
        if key in data and data[key] is None:
            raise InvalidInputError(f"'{key}' is required and cannot be cleared.")

    # Pass 2: mutate. `phone` is nullable, so an explicit None here is a
    # legitimate clear request, not a bug -- unlike full_name/is_active
    # above, which pass 1 already guarantees are never None at this point.
    if "full_name" in data:
        user.full_name = data["full_name"]
    if "email" in data:
        # Nullable: an explicit None clears it (schema already blank->None).
        user.email = data["email"]
    if "phone" in data:
        user.phone = data["phone"]
    if "is_active" in data:
        user.is_active = data["is_active"]
    if data.get("password"):
        # Owner decision: an Administrator may set any password here, free
        # of the self-service policy in app/services/password_policy.py --
        # no minimum length, no character set, no blocklist. This path is a
        # deliberate exception, not an oversight, and the credential it
        # produces is temporary by construction (see must_change_password
        # below), so the owner must replace it with a policy-conforming one
        # before they can use the application.
        #
        # The ONE check that still applies is not policy: bcrypt.hashpw
        # raises ValueError above 72 bytes, so without this an Administrator
        # typing a long password gets an unhandled HTTP 500 instead of a
        # message. Refusing it as INVALID_INPUT keeps the freedom the Owner
        # asked for while not leaving a crash on the path.
        if len(data["password"].encode("utf-8")) > MAXIMUM_PASSWORD_BYTES:
            raise InvalidInputError(
                f"Password must be at most {MAXIMUM_PASSWORD_BYTES} bytes when encoded "
                "as UTF-8. This is a limit of the password hashing algorithm, not a "
                "policy choice."
            )
        user.password_hash = hash_password(data["password"])
        # An Administrator setting somebody else's password produces a
        # TEMPORARY credential by definition: two people now know it. The
        # owner must replace it before they can use the application, and
        # auth_service.change_password is the only thing that clears this.
        user.must_change_password = True
        # And it clears any lockout. The Administrator is already resetting
        # the credential; leaving the account locked for another ten minutes
        # would just produce a second support call for the same incident.
        user.failed_login_attempts = 0
        user.locked_until = None
    if role_id is not None:
        user.role_id = role_id
    await db.flush()
    return user


def _operator_ids_subquery():
    """Roadmap PR17 Slice 2 (docs/archive/design/PR17_OPERATIONAL_REPORTS_PLAN.md
    §10.4/§11), extracted as a shared helper by Roadmap PR18B review
    4837668805 (PR18B-H2R): the single source of truth for "who counts as
    a historical operator" -- exactly the distinct `User` rows referenced
    by `BorrowTransaction.borrower_user_id` or `.received_by_user_id`, at
    least once, across all transactions -- a `SELECT DISTINCT` union of
    both FK columns. This is never every `User` row (that remains
    `list_users` above, reachable only via the Administrator-only
    `GET /users`) -- a Read Only account, or an Administrator who has
    never dispatched/received anything, is never in this set, regardless
    of role. `NULL` FK values contribute nothing to the set.

    Used by both `list_operators` (`GET /report-options/operators`) and
    `get_operator_by_id` (PR18B export filter-summary resolution) so the
    two call sites share one operator-visibility policy and can never
    diverge into two different bounded-lookup definitions."""
    return (
        select(BorrowTransaction.borrower_user_id)
        .where(BorrowTransaction.borrower_user_id.is_not(None))
        .union(
            select(BorrowTransaction.received_by_user_id).where(
                BorrowTransaction.received_by_user_id.is_not(None)
            )
        )
    )


async def get_operator_by_id(db: AsyncSession, user_id: uuid.UUID) -> User | None:
    """Roadmap PR18B review 4837668805 (PR18B-H2R): the same bounded
    operator population rule as `list_operators` below, applied to a
    single id. Returns `None` for a `user_id` that has never appeared as
    a dispatch/receipt operator -- even if it belongs to a real, active
    `User` row -- so a caller who only knows an arbitrary user UUID can
    never use this to discover that user's display name. Callers must
    never fall back to the unrestricted `get_by_id` above when the intent
    is operator-name resolution."""
    result = await db.execute(select(User).where(User.id == user_id, User.id.in_(_operator_ids_subquery())))
    return result.scalar_one_or_none()


async def list_operators(
    db: AsyncSession,
    *,
    q: str | None = None,
    limit: int = 100,
    cursor: str | None = None,
) -> tuple[list[User], str | None, int]:
    """Roadmap PR17 Slice 2 (docs/archive/design/PR17_OPERATIONAL_REPORTS_PLAN.md
    §10.4/§11): the bounded, report-scoped operator lookup behind
    `GET /report-options/operators`. Source/population rule documented on
    `_operator_ids_subquery` above.

    Both active and inactive operators are returned (§10.4 "Active/inactive
    behavior") -- `is_active` is left for the caller/schema to surface, not
    filtered out here; `User` rows are never deleted, only deactivated.

    Ordered `full_name ASC, id ASC` (a stable alphabetical order for a
    name-driven `<select>`), not `created_at` -- a distinct cursor basis
    from the reports' own chronological ordering (§10.1/§10.2).
    """
    filters = [User.id.in_(_operator_ids_subquery())]
    if q:
        # Same LIKE-wildcard-escaping technique as
        # app.crud.equipment.search_bcm -- a literal "%"/"_" in the typed
        # query must not act as a wildcard.
        escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        filters.append(User.full_name.ilike(f"%{escaped}%", escape="\\"))

    # Maintenance fix (cursor-hygiene technical debt recorded after Roadmap
    # PR17, GitHub PR #69): the cursor is parsed and validated *before* any
    # query runs (including the count query below) -- a malformed cursor
    # must fail fast with InvalidInputError, not after an already-wasted
    # COUNT against a row set the request will never see. Mirrors
    # `equipment_crud.list_for_verify_checklist`'s established convention
    # (PR68-Blocker3).
    cursor_filter = None
    if cursor:
        cursor_name, cursor_id = decode_alpha_cursor(cursor)
        # decode_alpha_cursor already rejects a malformed cursor (bad
        # Base64, corrupt JSON, missing "v"/"id" fields) as
        # InvalidInputError. The one further parsing step this function
        # performs itself -- cursor_id must be a valid UUID, since it is
        # compared against the native `Uuid`-typed id column below, not a
        # `cast(..., String)` comparison against `str(user.id)` (the latter
        # breaks on SQLite, whose `Uuid` type stores/CASTs without dashes
        # while `str(uuid.UUID(...))` always includes them, so the two
        # representations never compare equal and the cursor can never
        # advance past a tie) -- must be validated here too, for the same
        # reason: an otherwise well-formed cursor whose `id` field is not a
        # real UUID must not escape as an uncaught exception.
        try:
            cursor_uuid = uuid.UUID(cursor_id)
        except (ValueError, TypeError, AttributeError) as exc:
            raise InvalidInputError("Invalid or malformed pagination cursor.") from exc
        cursor_filter = or_(
            User.full_name > cursor_name,
            and_(User.full_name == cursor_name, User.id > cursor_uuid),
        )

    count_stmt = select(func.count()).select_from(User).where(and_(*filters))
    total = (await db.execute(count_stmt)).scalar_one()

    stmt = select(User).where(and_(*filters))
    if cursor_filter is not None:
        stmt = stmt.where(cursor_filter)
    stmt = stmt.order_by(User.full_name.asc(), User.id.asc()).limit(limit + 1)

    rows = list((await db.execute(stmt)).scalars().all())
    next_cursor = None
    if len(rows) > limit:
        last = rows[limit - 1]
        next_cursor = encode_alpha_cursor(last.full_name, str(last.id))
        rows = rows[:limit]
    return rows, next_cursor, total
