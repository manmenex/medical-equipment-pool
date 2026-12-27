import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt

from app.core.config import settings

_BCRYPT_ROUNDS = 12


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=_BCRYPT_ROUNDS)).decode("utf-8")


def verify_password(plain_password: str, password_hash: str) -> bool:
    return bcrypt.checkpw(plain_password.encode("utf-8"), password_hash.encode("utf-8"))


def _create_token(subject: str, expires_delta: timedelta, token_type: str, extra: dict[str, Any] | None = None) -> str:
    now = datetime.now(timezone.utc)
    payload: dict[str, Any] = {
        "sub": subject,
        "type": token_type,
        "iat": now,
        "exp": now + expires_delta,
        "jti": str(uuid.uuid4()),
    }
    if extra:
        payload.update(extra)
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def _auth_time_extra(auth_time: int | None, extra: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """``auth_time``: epoch seconds of the PASSWORD login that started the
    session. Set only at login, copied unchanged through refresh; never reset
    by a refresh (PR25E S5b, adoption fresh-login rule)."""
    out = dict(extra or {})
    if auth_time is not None:
        out["auth_time"] = int(auth_time)
    return out or None


def create_access_token(user_id: str, role: str, auth_time: int | None = None, session_version: int = 0) -> str:
    return _create_token(
        user_id,
        timedelta(minutes=settings.JWT_ACCESS_EXPIRE_MINUTES),
        "access",
        extra=_auth_time_extra(auth_time, {"role": role, "sv": int(session_version)}),
    )


def create_refresh_token(
    user_id: str, auth_time: int | None = None, session_version: int = 0, family: str | None = None
) -> str:
    # ``fam`` (D63): the sign-in this token descends from; kept by every renewal.
    return _create_token(
        user_id,
        timedelta(days=settings.JWT_REFRESH_EXPIRE_DAYS),
        "refresh",
        extra=_auth_time_extra(auth_time, {"sv": int(session_version), "fam": family or str(uuid.uuid4())}),
    )


def token_session_version_ok(payload: dict[str, Any], user_session_version: int | None) -> bool:
    """D46: a token is valid only for the user's current session version
    (a missing claim means version 0, i.e. issued before D46)."""
    try:
        return int(payload.get("sv", 0)) == int(user_session_version or 0)
    except (TypeError, ValueError):
        return False


def decode_expired_token(token: str) -> dict[str, Any] | None:
    """The claims of a genuine token that has only expired, else None (D63)."""
    try:
        return jwt.decode(
            token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM], options={"verify_exp": False}
        )
    except Exception:
        return None


def decode_token(token: str) -> dict[str, Any]:
    return jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
