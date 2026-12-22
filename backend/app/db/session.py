from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import settings

_engine_kwargs: dict = {"echo": settings.DEBUG, "pool_pre_ping": True}
if settings.DATABASE_URL.startswith("postgresql"):
    # Limits per connection so one stuck query or forgotten transaction cannot hold a
    # connection (and its row locks) for ever and slowly starve the whole app.
    # Alembic builds its own engine, so long migrations are not affected.
    _engine_kwargs.update(
        pool_size=20,
        max_overflow=10,
        connect_args={
            "timeout": 10,
            "server_settings": {
                "statement_timeout": "120000",
                "idle_in_transaction_session_timeout": "600000",
            },
        },
    )

engine = create_async_engine(settings.DATABASE_URL, **_engine_kwargs)
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    # Roadmap PR14A transaction-boundary audit
    # (docs/archive/audits/05-pr14a-transaction-boundary-audit.md): closing an
    # uncommitted session rolls back its transaction. That is the only
    # guarantee this dependency provides -- it does not commit on a clean
    # exit, does not retry or otherwise recover from a failure, and is not
    # a substitute for an explicit db.rollback() after a caught database
    # error. Every commit boundary is owned by the caller (endpoint,
    # service, or background job) that decided the request succeeded.
    async with AsyncSessionLocal() as session:
        yield session
