from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import AuthenticatedUser, require_roles
from app.auth.tokens import Identity
from app.db.session import get_session
from app.schemas.system import ErrorResponse, SuccessResponse
from app.schemas.users import AccessCheck, AuthStatus, ProfileInfo, ProfilePatch
from app.services.users import access_profile

router = APIRouter(
    prefix="/api/v1",
    tags=["Authentication and profiles"],
    responses={
        401: {"model": ErrorResponse, "description": "Missing or invalid access token"},
        403: {"model": ErrorResponse, "description": "Access forbidden"},
        429: {"model": ErrorResponse, "description": "Rate limit exceeded"},
        503: {"model": ErrorResponse, "description": "Required service unavailable"},
    },
)
Session = Annotated[AsyncSession, Depends(get_session)]
Administrator = Annotated[Identity, Depends(require_roles("admin"))]


@router.get("/users/me")
async def get_me(
    request: Request, response: Response, identity: AuthenticatedUser, session: Session
) -> SuccessResponse[ProfileInfo]:
    response.headers["Cache-Control"] = "no-store"
    profile = await access_profile(request, session, identity)
    return SuccessResponse(data=profile, request_id=request.state.request_id)


@router.patch("/users/me")
async def patch_me(
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    patch: ProfilePatch,
) -> SuccessResponse[ProfileInfo]:
    response.headers["Cache-Control"] = "no-store"
    profile = await access_profile(request, session, identity, patch)
    return SuccessResponse(data=profile, request_id=request.state.request_id)


@router.get("/auth/status")
async def auth_status(
    request: Request, response: Response, identity: AuthenticatedUser, session: Session
) -> SuccessResponse[AuthStatus]:
    response.headers["Cache-Control"] = "no-store"
    await access_profile(request, session, identity)
    return SuccessResponse(
        data=AuthStatus(identity_subject=identity.subject, roles=identity.roles),
        request_id=request.state.request_id,
    )


@router.get("/admin/access-check")
async def admin_access(
    request: Request, response: Response, identity: Administrator, session: Session
) -> SuccessResponse[AccessCheck]:
    response.headers["Cache-Control"] = "no-store"
    await access_profile(request, session, identity)
    return SuccessResponse(data=AccessCheck(), request_id=request.state.request_id)
