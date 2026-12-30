"""Async SQLAlchemy engine configured for Supabase Transaction Pooler / local PostgreSQL."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.core.config import Settings

_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None


def build_async_engine_kwargs(settings: Settings) -> dict[str, Any]:
    """Return engine kwargs disabling psycopg3 prepared statements for PgBouncer compatibility."""
    return {
        "pool_size": settings.db_pool_size,
        "max_overflow": settings.db_max_overflow,
        "pool_timeout": settings.db_pool_timeout_s,
        "pool_pre_ping": True,
        "connect_args": {
            "prepare_threshold": None,
        },
    }


def init_db(settings: Settings) -> AsyncEngine:
    """Initialize global async engine and session factory."""
    global _engine, _session_factory
    if _engine is None:
        _engine = create_async_engine(
            settings.database_url.get_secret_value(),
            **build_async_engine_kwargs(settings),
        )
        _session_factory = async_sessionmaker(
            bind=_engine,
            class_=AsyncSession,
            expire_on_commit=False,
        )
    return _engine


async def dispose_db() -> None:
    """Dispose global database engine pool gracefully during shutdown."""
    global _engine, _session_factory
    if _engine is not None:
        await _engine.dispose()
    _engine = None
    _session_factory = None


async def get_db_session() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency yielding a scoped async SQLAlchemy session."""
    if _session_factory is None:
        raise RuntimeError("Database engine is not initialized.")
    async with _session_factory() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise


async def check_pgvector_available(db: AsyncSession) -> bool:
    """Verify that PostgreSQL pgvector extension is installed and active."""
    res = await db.execute(
        text("SELECT extname FROM pg_extension WHERE extname = 'vector' LIMIT 1")
    )
    return res.scalar_one_or_none() == "vector"
