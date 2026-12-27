"""D48: passkey (WebAuthn) registration and sign-in.

Security shape (see docs/DECISION_LOG.md D48):
  * user verification (face/fingerprint/PIN) is REQUIRED at registration and at
    every assertion; the library rejects an assertion whose UV flag is unset.
  * RP ID and origin are the configured values only (exact origin and rpIdHash
    checks happen in the library).
  * challenges are server-side, single-use and expire after 5 minutes. Redis
    holds them when reachable; otherwise a bounded in-process store (this is a
    single-host deployment) so the feature does not silently weaken.
  * registering a passkey requires the account password again (a stolen access
    token is not enough to plant a persistent credential).
  * failed passkey sign-ins feed the same per-account failure counter/lockout
    as password failures and are audited.
  * nothing here logs or audits credential ids, keys, challenges or signatures.
"""
import json
import secrets
import time
import uuid
from datetime import datetime, timezone
from typing import Any

import sqlalchemy as sa
from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession
from webauthn import (
    base64url_to_bytes,
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers.structs import (
    AuthenticatorAttachment,
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from app.core.audit import (
    AUDIT_ACTION_LOGIN_FAILURE,
    AUDIT_ACTION_PASSKEY_DELETE,
    AUDIT_ACTION_PASSKEY_LOGIN,
    AUDIT_ACTION_PASSKEY_REGISTER,
    AUDIT_ENTITY_AUTH,
    AUDIT_ENTITY_USER,
    commit_best_effort,
    record_audit_event,
    record_best_effort_audit_event,
)
from app.core.config import settings
from app.core.exceptions import DomainError, ResourceNotFoundError
from app.core.redis import get_redis
from app.core.security import verify_password
from app.models.user import User
from app.models.user_passkey import UserPasskey
from app.services import auth_service
from app.services.auth_service import InvalidCredentialsError

CHALLENGE_TTL_SECONDS = 300
MAX_LABEL_LENGTH = 100
_MEMORY_CHALLENGES: dict[str, tuple[float, dict[str, Any]]] = {}
_MEMORY_MAX = 5000
_RP_NAME = "Medical Equipment Pool"


class PasskeysDisabledError(DomainError):
    code = "PASSKEYS_DISABLED"
    status_code = 404


class PasskeyChallengeError(DomainError):
    """Unknown, expired, reused or mismatched challenge."""

    code = "PASSKEY_CHALLENGE_INVALID"
    status_code = 400


class PasskeyVerificationError(DomainError):
    code = "PASSKEY_VERIFICATION_FAILED"
    status_code = 400


class PasskeyForbiddenError(DomainError):
    code = "PASSKEY_FORBIDDEN"
    status_code = 403


def _config() -> tuple[str, str]:
    cfg = settings.webauthn_config()
    if cfg is None:
        raise PasskeysDisabledError("Passkeys are not enabled on this server.")
    return cfg


# --- challenge store --------------------------------------------------------


def _purge_memory(now: float) -> None:
    for key in [k for k, (exp, _) in _MEMORY_CHALLENGES.items() if exp <= now]:
        _MEMORY_CHALLENGES.pop(key, None)
    while len(_MEMORY_CHALLENGES) >= _MEMORY_MAX:  # drop the oldest
        _MEMORY_CHALLENGES.pop(next(iter(_MEMORY_CHALLENGES)), None)


async def store_challenge(challenge: bytes, purpose: str, user_id: str | None) -> str:
    challenge_id = secrets.token_urlsafe(24)
    record = {"c": challenge.hex(), "p": purpose, "u": user_id}
    try:
        await get_redis().set(f"passkey_chal:{challenge_id}", json.dumps(record), ex=CHALLENGE_TTL_SECONDS)
        return challenge_id
    except Exception:
        now = time.monotonic()
        _purge_memory(now)
        _MEMORY_CHALLENGES[challenge_id] = (now + CHALLENGE_TTL_SECONDS, record)
        return challenge_id


async def pop_challenge(challenge_id: str, purpose: str, user_id: str | None) -> bytes:
    """Consumes the challenge (single use, even when the check then fails)."""
    record: dict[str, Any] | None = None
    try:
        raw = await get_redis().getdel(f"passkey_chal:{challenge_id}")
        record = json.loads(raw) if raw else None
    except Exception:
        record = None
    if record is None:
        entry = _MEMORY_CHALLENGES.pop(challenge_id, None)
        if entry is not None and entry[0] > time.monotonic():
            record = entry[1]
    if record is None or record.get("p") != purpose or record.get("u") != user_id:
        raise PasskeyChallengeError("Passkey challenge is invalid or expired; start again.")
    return bytes.fromhex(record["c"])


# --- helpers ----------------------------------------------------------------


def _clean_label(label: str | None) -> str:
    cleaned = " ".join((label or "").split())[:MAX_LABEL_LENGTH]
    return cleaned or "อุปกรณ์"


async def list_passkeys(db: AsyncSession, user_id: uuid.UUID) -> list[UserPasskey]:
    result = await db.execute(
        sa.select(UserPasskey).where(UserPasskey.user_id == user_id).order_by(UserPasskey.created_at)
    )
    return list(result.scalars().all())


async def _passkey_failure(
    db: AsyncSession, user: User | None, *, request: Request | None
) -> None:
    """Same accounting as a wrong password: audited and counted against the
    account (which locks it when lockout is enabled)."""
    await record_best_effort_audit_event(
        db,
        actor_user_id=None,
        action=AUDIT_ACTION_LOGIN_FAILURE,
        entity_type=AUDIT_ENTITY_AUTH,
        entity_id=user.id if user is not None else None,
        request=request,
    )
    if user is not None and user.is_active:
        await auth_service._record_failed_attempt(db, user, request=request)
    await commit_best_effort(db)


# --- registration (authenticated, self only) ---------------------------------


async def begin_registration(
    db: AsyncSession, user: User, *, password: str, request: Request | None = None
) -> tuple[str, dict]:
    rp_id, _origin = _config()
    if auth_service.is_locked(user):
        raise auth_service._locked_error(user, what="attempts")
    if not verify_password(password, user.password_hash):
        # Same secret as login, so the same counter and audit trail.
        await _passkey_failure(db, user, request=request)
        raise InvalidCredentialsError("Password is incorrect")

    existing = await list_passkeys(db, user.id)
    options = generate_registration_options(
        rp_id=rp_id,
        rp_name=_RP_NAME,
        user_id=user.id.bytes,
        user_name=user.employee_code,
        user_display_name=user.full_name,
        # Device-only: prefer this device's own Face ID / fingerprint. The OS or
        # browser may still offer other options (QR, security key); we cannot
        # fully disable them, the platform attachment is only a strong hint.
        authenticator_selection=AuthenticatorSelectionCriteria(
            authenticator_attachment=AuthenticatorAttachment.PLATFORM,
            resident_key=ResidentKeyRequirement.REQUIRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
        exclude_credentials=[PublicKeyCredentialDescriptor(id=p.credential_id) for p in existing],
    )
    challenge_id = await store_challenge(options.challenge, "register", str(user.id))
    return challenge_id, json.loads(options_to_json(options))


async def finish_registration(
    db: AsyncSession,
    user: User,
    *,
    challenge_id: str,
    credential: dict,
    label: str | None,
    request: Request | None = None,
) -> UserPasskey:
    rp_id, origin = _config()
    challenge = await pop_challenge(challenge_id, "register", str(user.id))
    try:
        verified = verify_registration_response(
            credential=credential,
            expected_challenge=challenge,
            expected_rp_id=rp_id,
            expected_origin=origin,
            require_user_verification=True,
        )
    except Exception as exc:
        raise PasskeyVerificationError("Passkey registration could not be verified.") from exc

    taken = await db.execute(
        sa.select(UserPasskey.id).where(UserPasskey.credential_id == verified.credential_id)
    )
    if taken.first() is not None:
        raise PasskeyVerificationError("This passkey is already registered.")

    transports = None
    raw_transports = (credential.get("response") or {}).get("transports")
    if isinstance(raw_transports, list):
        transports = [str(t)[:20] for t in raw_transports[:8]]

    row = UserPasskey(
        user_id=user.id,
        credential_id=verified.credential_id,
        public_key=verified.credential_public_key,
        sign_count=verified.sign_count,
        transports=transports,
        label=_clean_label(label),
        created_at=datetime.now(timezone.utc),
    )
    db.add(row)
    await record_audit_event(
        db,
        actor_user_id=user.id,
        action=AUDIT_ACTION_PASSKEY_REGISTER,
        entity_type=AUDIT_ENTITY_USER,
        entity_id=user.id,
        request=request,
    )
    await db.commit()
    return row


async def delete_passkey(
    db: AsyncSession, user: User, passkey_id: uuid.UUID, *, request: Request | None = None
) -> None:
    row = await db.get(UserPasskey, passkey_id)
    if row is None:
        raise ResourceNotFoundError("Passkey not found")
    if row.user_id != user.id:
        raise PasskeyForbiddenError("You can only delete your own passkeys.")
    await db.delete(row)
    await record_audit_event(
        db,
        actor_user_id=user.id,
        action=AUDIT_ACTION_PASSKEY_DELETE,
        entity_type=AUDIT_ENTITY_USER,
        entity_id=user.id,
        request=request,
    )
    await db.commit()


# --- sign-in (unauthenticated) -----------------------------------------------


async def begin_authentication() -> tuple[str, dict]:
    rp_id, _origin = _config()
    options = generate_authentication_options(
        rp_id=rp_id, user_verification=UserVerificationRequirement.REQUIRED
    )
    challenge_id = await store_challenge(options.challenge, "login", None)
    return challenge_id, json.loads(options_to_json(options))


async def finish_authentication(
    db: AsyncSession, *, challenge_id: str, credential: dict, request: Request | None = None
) -> tuple[User, Any, str, str]:
    rp_id, origin = _config()
    challenge = await pop_challenge(challenge_id, "login", None)

    try:
        raw_id = base64url_to_bytes(str(credential.get("rawId") or credential.get("id") or ""))
    except Exception:
        raw_id = b""
    row = None
    if raw_id:
        row = (
            await db.execute(sa.select(UserPasskey).where(UserPasskey.credential_id == raw_id))
        ).scalar_one_or_none()
    user = await db.get(User, row.user_id) if row is not None else None

    if row is None or user is None:
        await _passkey_failure(db, None, request=request)
        raise InvalidCredentialsError("Passkey sign-in failed")
    if auth_service.is_locked(user):
        await _passkey_failure(db, None, request=request)
        raise auth_service._locked_error(user, what="sign-in attempts")
    if not user.is_active:
        await _passkey_failure(db, user, request=request)
        raise InvalidCredentialsError("Passkey sign-in failed")

    try:
        verified = verify_authentication_response(
            credential=credential,
            expected_challenge=challenge,
            expected_rp_id=rp_id,
            expected_origin=origin,
            credential_public_key=row.public_key,
            credential_current_sign_count=row.sign_count,
            require_user_verification=True,
        )
    except Exception:
        await _passkey_failure(db, user, request=request)
        raise InvalidCredentialsError("Passkey sign-in failed")

    # Persist the counter before issuing tokens: a cloned authenticator replaying
    # an old counter is rejected by the library on the next attempt.
    await db.execute(
        sa.update(UserPasskey)
        .where(UserPasskey.id == row.id)
        .values(sign_count=verified.new_sign_count, last_used_at=datetime.now(timezone.utc))
    )
    await db.commit()
    await db.refresh(user)
    return await auth_service.complete_login(
        db, user, request=request, audit_action=AUDIT_ACTION_PASSKEY_LOGIN
    )
