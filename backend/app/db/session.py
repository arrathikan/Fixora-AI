from collections.abc import AsyncIterator

from fastapi import HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.db.config import DatabaseSettings


class Database:
    def __init__(self, settings: DatabaseSettings) -> None:
        self.readiness_timeout = settings.readiness_timeout
        self.engine = create_async_engine(
            settings.url(),
            connect_args={"connect_timeout": settings.connect_timeout},
            pool_size=settings.pool_size,
            max_overflow=settings.max_overflow,
            pool_timeout=settings.pool_timeout,
            pool_pre_ping=True,
            hide_parameters=True,
        )
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)

    async def close(self) -> None:
        await self.engine.dispose()


def get_database(request: Request) -> Database | None:
    return getattr(request.app.state, "database", None)


async def get_session(request: Request) -> AsyncIterator[AsyncSession]:
    database = get_database(request)
    if database is None:
        raise HTTPException(status_code=503)
    async with database.sessions() as session:
        yield session
