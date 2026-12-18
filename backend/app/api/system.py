from asyncio import timeout

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import Settings
from app.core.errors import error_response
from app.db.session import get_database
from app.schemas.system import (
    ErrorResponse,
    HealthInfo,
    ReadinessInfo,
    SuccessResponse,
    VersionInfo,
)

API_VERSION = "v1"
API_PREFIX = f"/api/{API_VERSION}"
root_router = APIRouter(tags=["System"])
v1_router = APIRouter(prefix=API_PREFIX, tags=["System"])


@root_router.get("/health", summary="Check application availability")
@v1_router.get("/health", summary="Check application availability")
async def health(request: Request, response: Response) -> SuccessResponse[HealthInfo]:
    settings: Settings = request.app.state.settings
    response.headers["Cache-Control"] = "no-store"
    return SuccessResponse(
        data=HealthInfo(service=settings.app_name), request_id=request.state.request_id
    )


@v1_router.get(
    "/ready",
    summary="Check database readiness",
    response_model=SuccessResponse[ReadinessInfo],
    responses={503: {"model": ErrorResponse, "description": "Database unavailable"}},
)
async def ready(
    request: Request, response: Response
) -> SuccessResponse[ReadinessInfo] | JSONResponse:
    headers = {"Cache-Control": "no-store"}
    database = get_database(request)
    if database is not None:
        try:
            async with timeout(database.readiness_timeout), database.sessions() as session:
                await session.execute(text("SELECT 1"))
        except (SQLAlchemyError, TimeoutError):
            pass
        else:
            response.headers.update(headers)
            return SuccessResponse(data=ReadinessInfo(), request_id=request.state.request_id)

    return error_response(request, 503, "DATABASE_UNAVAILABLE", "Database unavailable", headers)


@v1_router.get("/version", summary="Get the application and API versions")
async def version(request: Request) -> SuccessResponse[VersionInfo]:
    settings: Settings = request.app.state.settings
    return SuccessResponse(
        data=VersionInfo(
            service=settings.app_name, version=settings.app_version, api_version=API_VERSION
        ),
        request_id=request.state.request_id,
    )
