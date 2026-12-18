from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import AuthenticatedUser
from app.db.session import get_session
from app.schemas.devices import (
    DeviceCreate,
    DeviceInfo,
    DeviceList,
    DevicePatch,
    PassportInfo,
    RecordCreate,
    RecordInfo,
)
from app.schemas.system import ErrorResponse, SuccessResponse
from app.services import devices

router = APIRouter(
    prefix="/api/v1/devices",
    tags=["Device passport"],
    responses={
        401: {"model": ErrorResponse},
        403: {"model": ErrorResponse},
        404: {"model": ErrorResponse},
        409: {"model": ErrorResponse},
        429: {"model": ErrorResponse},
        503: {"model": ErrorResponse},
    },
)
Session = Annotated[AsyncSession, Depends(get_session)]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]


@router.get("")
async def list_owned_devices(
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    limit: Limit = 20,
    offset: Offset = 0,
) -> SuccessResponse[DeviceList]:
    response.headers["Cache-Control"] = "no-store"
    async with devices.owner_transaction(request, session, identity) as owner:
        result = await devices.list_devices(session, owner, limit, offset)
    return SuccessResponse(data=result, request_id=request.state.request_id)


@router.post("", status_code=201)
async def register_device(
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    data: DeviceCreate,
) -> SuccessResponse[DeviceInfo]:
    response.headers["Cache-Control"] = "no-store"
    async with devices.owner_transaction(request, session, identity) as owner:
        result = await devices.create_device(session, owner, data)
    return SuccessResponse(data=result, request_id=request.state.request_id)


@router.get("/{device_id}")
async def read_device(
    device_id: UUID,
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
) -> SuccessResponse[DeviceInfo]:
    response.headers["Cache-Control"] = "no-store"
    async with devices.owner_transaction(request, session, identity) as owner:
        result = await devices.device_info(
            session, await devices.require_device(session, owner, device_id)
        )
    return SuccessResponse(data=result, request_id=request.state.request_id)


@router.patch("/{device_id}")
async def edit_device(
    device_id: UUID,
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    data: DevicePatch,
) -> SuccessResponse[DeviceInfo]:
    response.headers["Cache-Control"] = "no-store"
    async with devices.owner_transaction(request, session, identity) as owner:
        result = await devices.update_device(
            session, await devices.require_device(session, owner, device_id), data
        )
    return SuccessResponse(data=result, request_id=request.state.request_id)


@router.delete("/{device_id}", status_code=204)
async def delete_device(
    device_id: UUID, request: Request, identity: AuthenticatedUser, session: Session
) -> Response:
    async with devices.owner_transaction(request, session, identity) as owner:
        await session.delete(await devices.require_device(session, owner, device_id))
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@router.get("/{device_id}/passport")
async def read_passport(
    device_id: UUID,
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    limit: Limit = 20,
    offset: Offset = 0,
) -> SuccessResponse[PassportInfo]:
    response.headers["Cache-Control"] = "no-store"
    async with devices.owner_transaction(request, session, identity) as owner:
        result = await devices.passport(
            session, await devices.require_device(session, owner, device_id), limit, offset
        )
    return SuccessResponse(data=result, request_id=request.state.request_id)


@router.post("/{device_id}/passport/records", status_code=201)
async def write_record(
    device_id: UUID,
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    data: RecordCreate,
) -> SuccessResponse[RecordInfo]:
    response.headers["Cache-Control"] = "no-store"
    async with devices.owner_transaction(request, session, identity) as owner:
        result = await devices.add_record(
            session, await devices.require_device(session, owner, device_id), data
        )
    return SuccessResponse(data=result, request_id=request.state.request_id)


@router.delete("/{device_id}/passport/records/{record_id}", status_code=204)
async def delete_record(
    device_id: UUID,
    record_id: UUID,
    request: Request,
    identity: AuthenticatedUser,
    session: Session,
) -> Response:
    async with devices.owner_transaction(request, session, identity) as owner:
        await devices.remove_record(
            session, await devices.require_device(session, owner, device_id), record_id
        )
    return Response(status_code=204, headers={"Cache-Control": "no-store"})
