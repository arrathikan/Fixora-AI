from fastapi import APIRouter, Request, Response

from app.core.config import Settings
from app.schemas.system import HealthInfo, SuccessResponse, VersionInfo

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


@v1_router.get("/version", summary="Get the application and API versions")
async def version(request: Request) -> SuccessResponse[VersionInfo]:
    settings: Settings = request.app.state.settings
    return SuccessResponse(
        data=VersionInfo(
            service=settings.app_name, version=settings.app_version, api_version=API_VERSION
        ),
        request_id=request.state.request_id,
    )
