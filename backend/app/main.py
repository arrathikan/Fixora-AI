import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.exc import SQLAlchemyError
from starlette.types import ASGIApp
from websockets.asyncio.client import connect

from app.api.devices import router as devices_router
from app.api.knowledge import router as knowledge_router
from app.api.live import router as live_router
from app.api.system import root_router, v1_router
from app.api.users import router as users_router
from app.auth.dependencies import RateLimiter
from app.auth.tokens import TokenVerifier
from app.core.config import Settings
from app.core.errors import register_exception_handlers
from app.core.logging import configure_logging, logger
from app.core.middleware import REQUEST_ID_HEADER, RequestContextMiddleware
from app.db.config import DatabaseSettings
from app.db.session import Database
from app.live.runtime import LiveRuntime
from app.schemas.system import ErrorResponse
from app.services.live import sweep


async def reap_live_sessions(database: Database, settings: Settings) -> None:
    while True:
        await asyncio.sleep(5)
        try:
            await sweep(database, settings)
        except SQLAlchemyError:
            logger.warning("live_session_cleanup_unavailable")


def create_app(
    settings: Settings | None = None,
    database_settings: DatabaseSettings | None = None,
    *,
    jwks_transport: httpx.AsyncBaseTransport | None = None,
    openrouter_connector=connect,
) -> ASGIApp:
    settings = settings or Settings()
    configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(api: FastAPI) -> AsyncIterator[None]:
        db_settings = database_settings or DatabaseSettings()
        database = Database(db_settings) if db_settings.password is not None else None
        api.state.database = database
        api.state.auth_ip_limiter = RateLimiter(settings.auth_ip_rate_limit_per_minute)
        api.state.auth_user_limiter = RateLimiter(settings.auth_rate_limit_per_minute)
        api.state.knowledge_upload_limiter = RateLimiter(8)
        api.state.knowledge_search_limiter = RateLimiter(30)
        api.state.live_runtime = LiveRuntime(
            settings.live_max_connections,
            settings.live_ticket_seconds,
            settings.gemini_live_max_connections,
        )
        reaper = asyncio.create_task(reap_live_sessions(database, settings)) if database else None
        try:
            async with httpx.AsyncClient(
                timeout=3, follow_redirects=False, transport=jwks_transport, trust_env=False
            ) as jwks_client:
                api.state.token_verifier = TokenVerifier(settings, jwks_client)
                yield
        finally:
            if reaper is not None:
                reaper.cancel()
                with suppress(asyncio.CancelledError):
                    await reaper
            if database is not None:
                await database.close()

    api = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        summary="Fixora AI system, authentication and user profile interface",
        lifespan=lifespan,
        responses={500: {"model": ErrorResponse, "description": "Internal application error"}},
    )
    api.state.settings = settings
    api.state.openrouter_connector = openrouter_connector
    register_exception_handlers(api)
    api.include_router(root_router)
    api.include_router(v1_router)
    api.include_router(users_router)
    api.include_router(devices_router)
    api.include_router(live_router)
    api.include_router(knowledge_router)

    # CORS and request IDs also apply to preflights and FastAPI's unexpected error responses.
    return RequestContextMiddleware(
        CORSMiddleware(
            api,
            allow_origins=settings.cors_origins,
            allow_methods=["GET", "POST", "PATCH", "DELETE"],
            allow_headers=[REQUEST_ID_HEADER, "Authorization", "Content-Type"],
            expose_headers=[REQUEST_ID_HEADER],
        )
    )
