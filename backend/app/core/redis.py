import hashlib
import json
import logging
from typing import Any

import redis.asyncio as redis

from app.core.config import settings

logger = logging.getLogger(__name__)

_redis_client: redis.Redis | None = None


def _redact(value: str) -> str:
    """Log-safe representation of a potentially sensitive identifier.

    Cache keys and JTIs are not guaranteed to be free of sensitive content
    (a cache key may be built from user-supplied data), so this never
    includes any substring of the original value, regardless of its
    length — only a short SHA-256-derived correlation hash and the input's
    length, so repeated failures against the same key/jti can still be
    correlated across log lines without ever writing the identifier itself,
    even partially.
    """
    digest = hashlib.sha256(value.encode("utf-8")).hexdigest()[:12]
    return f"sha256:{digest}(len={len(value)})"


def get_redis() -> redis.Redis:
    global _redis_client
    if _redis_client is None:
        # Every caller treats a Redis failure as "cache unavailable". Without a time
        # limit a Redis that hangs (rather than refuses) would hang sign-in instead.
        _redis_client = redis.from_url(
            settings.REDIS_URL,
            decode_responses=True,
            socket_connect_timeout=2,
            socket_timeout=2,
            health_check_interval=30,
        )
    return _redis_client


async def cache_get(key: str) -> Any | None:
    if not settings.CACHE_ENABLED:
        return None
    try:
        client = get_redis()
        raw = await client.get(key)
        return json.loads(raw) if raw else None
    except Exception as exc:
        logger.warning("Redis cache_get failed key=%s: %s: %s", _redact(key), type(exc).__name__, exc)
        return None


async def cache_set(key: str, value: Any, ttl_seconds: int) -> None:
    if not settings.CACHE_ENABLED:
        return
    try:
        client = get_redis()
        await client.set(key, json.dumps(value, default=str), ex=ttl_seconds)
    except Exception as exc:
        logger.warning("Redis cache_set failed key=%s: %s: %s", _redact(key), type(exc).__name__, exc)


async def store_refresh_token(jti: str, user_id: str, ttl_seconds: int) -> bool:
    """True when stored. A token that was not stored is refused once Redis is back."""
    try:
        client = get_redis()
        await client.set(f"refresh:{jti}", user_id, ex=ttl_seconds)
        return True
    except Exception as exc:
        logger.warning("Redis store_refresh_token failed jti=%s: %s: %s", _redact(jti), type(exc).__name__, exc)
        return False


async def revoke_refresh_family(family: str, ttl_seconds: int) -> None:
    """D63: end every token renewed from the same sign-in, including one being issued
    right now to a refresh that races this sign-out."""
    try:
        client = get_redis()
        await client.set(f"refresh-family-ended:{family}", "1", ex=ttl_seconds)
    except Exception as exc:
        logger.warning("Redis revoke_refresh_family failed: %s: %s", type(exc).__name__, exc)


async def is_refresh_family_ended(family: str) -> bool:
    try:
        client = get_redis()
        return await client.get(f"refresh-family-ended:{family}") is not None
    except Exception:
        return False  # same fail-open rule as is_refresh_token_valid, which logs it


async def is_refresh_token_valid(jti: str, user_id: str) -> bool:
    try:
        client = get_redis()
        stored = await client.get(f"refresh:{jti}")
        return stored == user_id
    except Exception as exc:
        # Redis unavailable: fail open on JWT validity alone rather than locking
        # every user out because the cache is down.
        logger.error(
            "Redis unavailable during refresh-token validation jti=%s; failing open "
            "(treating token as valid): %s: %s",
            _redact(jti),
            type(exc).__name__,
            exc,
        )
        return True


async def shorten_refresh_token(jti: str, max_ttl_seconds: int) -> None:
    """D63: a renewed session's previous token stays usable only briefly (never longer
    than it already was), in case the device did not receive the new one."""
    try:
        client = get_redis()
        ttl = await client.ttl(f"refresh:{jti}")
        if ttl > max_ttl_seconds:
            await client.expire(f"refresh:{jti}", max_ttl_seconds)
    except Exception as exc:
        logger.warning("Redis shorten_refresh_token failed jti=%s: %s: %s", _redact(jti), type(exc).__name__, exc)


async def revoke_refresh_token(jti: str) -> None:
    try:
        client = get_redis()
        await client.delete(f"refresh:{jti}")
    except Exception as exc:
        logger.warning("Redis revoke_refresh_token failed jti=%s: %s: %s", _redact(jti), type(exc).__name__, exc)


async def revoke_all_refresh_tokens_for_user(user_id: str) -> int:
    """Delete every stored refresh token belonging to `user_id`.

    Tokens are stored as `refresh:<jti>` -> user_id, so this scans that prefix.
    Best effort like the other helpers: a Redis outage is logged, not raised.
    """
    removed = 0
    try:
        client = get_redis()
        async for key in client.scan_iter(match="refresh:*"):
            if await client.get(key) == user_id:
                await client.delete(key)
                removed += 1
    except Exception as exc:
        logger.warning("Redis revoke_all_refresh_tokens_for_user failed: %s: %s", type(exc).__name__, exc)
    return removed


async def cache_delete_prefix(prefix: str) -> None:
    if not settings.CACHE_ENABLED:
        return
    try:
        client = get_redis()
        async for key in client.scan_iter(match=f"{prefix}*"):
            await client.delete(key)
    except Exception as exc:
        logger.warning(
            "Redis cache_delete_prefix failed prefix=%s: %s: %s", _redact(prefix), type(exc).__name__, exc
        )
