from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, WebSocket
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import AuthenticatedUser
from app.db.session import get_session
from app.live.gateway import live_socket
from app.live.runtime import LiveRuntime
from app.live.tickets import TicketCapacityExceeded
from app.models.live import TERMINAL_STATUSES
from app.schemas.live import ConnectionTicket, SessionCreate, SessionEnd, SessionInfo, SessionList
from app.schemas.system import ErrorResponse, SuccessResponse
from app.services import live
from app.services.devices import owner_transaction

router = APIRouter(
    prefix="/api/v1/live",
    tags=["Live media"],
    responses={code: {"model": ErrorResponse} for code in (401, 403, 404, 409, 429, 503)},
)
Session = Annotated[AsyncSession, Depends(get_session)]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]


def runtime(request: Request) -> LiveRuntime:
    return request.app.state.live_runtime


@router.post("/sessions", status_code=201)
async def create_session(
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    data: SessionCreate,
) -> SuccessResponse[SessionInfo]:
    response.headers["Cache-Control"] = "no-store"
    async with owner_transaction(request, session, identity) as owner:
        result = await live.create_session(
            session, owner, identity, data, request.app.state.settings
        )
    return SuccessResponse(data=result, request_id=request.state.request_id)


@router.get("/sessions")
async def list_sessions(
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    limit: Limit = 20,
    offset: Offset = 0,
    device_id: UUID | None = None,
) -> SuccessResponse[SessionList]:
    response.headers["Cache-Control"] = "no-store"
    async with owner_transaction(request, session, identity) as owner:
        result = await live.list_sessions(
            session, owner, request.app.state.settings, limit, offset, device_id
        )
    return SuccessResponse(data=result, request_id=request.state.request_id)


@router.get("/sessions/{session_id}")
async def read_session(
    session_id: UUID,
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
) -> SuccessResponse[SessionInfo]:
    response.headers["Cache-Control"] = "no-store"
    async with owner_transaction(request, session, identity) as owner:
        result = await live.get_session_info(session, owner, session_id, request.app.state.settings)
    return SuccessResponse(data=result, request_id=request.state.request_id)


@router.post("/sessions/{session_id}/connection-ticket")
async def issue_ticket(
    session_id: UUID,
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
) -> SuccessResponse[ConnectionTicket]:
    response.headers["Cache-Control"] = "no-store"
    async with owner_transaction(request, session, identity) as owner:
        info = await live.prepare_ticket(
            session, owner, session_id, identity, request.app.state.settings
        )
    authorization_deadline = datetime.fromtimestamp(
        min(identity.expires_at, info.expires_at.timestamp()),
        UTC,
    )
    try:
        token, grant = runtime(request).tickets.issue(
            info.id,
            owner,
            info.client_platform,
            authorization_deadline,
            info.expires_at,
        )
    except TicketCapacityExceeded:
        raise HTTPException(status_code=503) from None
    except ValueError:
        raise HTTPException(status_code=401) from None
    return SuccessResponse(
        data=ConnectionTicket(ticket=token, expires_at=grant.expires_at),
        request_id=request.state.request_id,
    )


async def mutate(
    session_id: UUID,
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    action: Literal["pause", "resume", "end"],
    reason: str = "user_ended",
) -> SuccessResponse[SessionInfo]:
    response.headers["Cache-Control"] = "no-store"
    async with owner_transaction(request, session, identity) as owner:
        result = await live.change_session(
            session, owner, session_id, action, request.app.state.settings, reason
        )
    live_runtime = runtime(request)
    live_runtime.notify(session_id, result.status)
    if result.status in TERMINAL_STATUSES:
        live_runtime.tickets.revoke(session_id)
    return SuccessResponse(data=result, request_id=request.state.request_id)


@router.post("/sessions/{session_id}/pause")
async def pause_session(
    session_id: UUID,
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
) -> SuccessResponse[SessionInfo]:
    return await mutate(session_id, request, response, identity, session, "pause")


@router.post("/sessions/{session_id}/resume")
async def resume_session(
    session_id: UUID,
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
) -> SuccessResponse[SessionInfo]:
    return await mutate(session_id, request, response, identity, session, "resume")


@router.post("/sessions/{session_id}/end")
async def end_session(
    session_id: UUID,
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    data: SessionEnd | None = None,
) -> SuccessResponse[SessionInfo]:
    return await mutate(
        session_id, request, response, identity, session, "end", (data or SessionEnd()).reason
    )


@router.websocket("/ws/{session_id}")
async def connect_live(websocket: WebSocket, session_id: UUID) -> None:
    await live_socket(websocket, session_id)
