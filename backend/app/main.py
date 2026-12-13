from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.types import ASGIApp

from app.api.system import root_router, v1_router
from app.core.config import Settings
from app.core.errors import register_exception_handlers
from app.core.logging import configure_logging
from app.core.middleware import REQUEST_ID_HEADER, RequestContextMiddleware
from app.schemas.system import ErrorResponse


def create_app(settings: Settings | None = None) -> ASGIApp:
    settings = settings or Settings()
    configure_logging(settings.log_level)

    api = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        summary="Fixora AI application health and version interface",
        responses={500: {"model": ErrorResponse, "description": "Internal application error"}},
    )
    api.state.settings = settings
    register_exception_handlers(api)
    api.include_router(root_router)
    api.include_router(v1_router)

    # CORS and request IDs also apply to preflights and FastAPI's unexpected error responses.
    return RequestContextMiddleware(
        CORSMiddleware(
            api,
            allow_origins=settings.cors_origins,
            allow_methods=["GET"],
            allow_headers=[REQUEST_ID_HEADER],
            expose_headers=[REQUEST_ID_HEADER],
        )
    )
