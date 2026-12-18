import hashlib
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import UUID

from fastapi import HTTPException, Request
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.tokens import Identity
from app.models.device import Device, PassportRecord
from app.repositories.devices import device_page, model_match, owned_device, record_page
from app.schemas.devices import (
    DeviceCreate,
    DeviceInfo,
    DeviceList,
    DevicePatch,
    PassportInfo,
    RecordCreate,
    RecordInfo,
)
from app.services.users import active_profile


@asynccontextmanager
async def owner_transaction(
    request: Request, session: AsyncSession, identity: Identity
) -> AsyncIterator[UUID]:
    try:
        async with session.begin():
            profile = await active_profile(request, session, identity)
            yield profile.id
    except SQLAlchemyError:
        raise HTTPException(status_code=503) from None


async def require_device(session: AsyncSession, owner_id: UUID, device_id: UUID) -> Device:
    device = await owned_device(session, owner_id, device_id)
    if device is None:
        raise HTTPException(status_code=404)
    return device


async def device_info(session: AsyncSession, device: Device) -> DeviceInfo:
    return DeviceInfo(
        id=device.id,
        category=device.category,
        manufacturer=device.manufacturer,
        model=device.model,
        variant=device.variant,
        nickname=device.nickname,
        purchase_date=device.purchase_date,
        model_match=await model_match(session, device),
        created_at=device.created_at,
        updated_at=device.updated_at,
    )


def fingerprint(data: DeviceCreate | RecordCreate) -> str:
    payload = data.model_dump(mode="json", exclude={"client_request_id"})
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


async def list_devices(
    session: AsyncSession, owner_id: UUID, limit: int, offset: int
) -> DeviceList:
    devices, total = await device_page(session, owner_id, limit, offset)
    return DeviceList(
        items=[await device_info(session, device) for device in devices],
        total=total,
        limit=limit,
        offset=offset,
    )


async def create_device(session: AsyncSession, owner_id: UUID, data: DeviceCreate) -> DeviceInfo:
    checksum = fingerprint(data) if data.client_request_id else None
    if data.client_request_id:
        existing = await session.scalar(
            select(Device).where(
                Device.owner_id == owner_id, Device.client_request_id == data.client_request_id
            )
        )
        if existing is not None:
            if existing.request_fingerprint != checksum:
                raise HTTPException(status_code=409)
            return await device_info(session, existing)
    device = Device(owner_id=owner_id, request_fingerprint=checksum, **data.model_dump())
    session.add(device)
    await session.flush()
    await session.refresh(device)
    return await device_info(session, device)


async def update_device(session: AsyncSession, device: Device, data: DevicePatch) -> DeviceInfo:
    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(device, field, value)
    await session.flush()
    await session.refresh(device)
    return await device_info(session, device)


async def passport(session: AsyncSession, device: Device, limit: int, offset: int) -> PassportInfo:
    records, total = await record_page(session, device.id, limit, offset)
    return PassportInfo(
        device=await device_info(session, device),
        records=[RecordInfo.model_validate(record) for record in records],
        total=total,
        limit=limit,
        offset=offset,
    )


async def add_record(session: AsyncSession, device: Device, data: RecordCreate) -> RecordInfo:
    checksum = fingerprint(data) if data.client_request_id else None
    if data.client_request_id:
        existing = await session.scalar(
            select(PassportRecord).where(
                PassportRecord.device_id == device.id,
                PassportRecord.client_request_id == data.client_request_id,
            )
        )
        if existing is not None:
            if existing.request_fingerprint != checksum:
                raise HTTPException(status_code=409)
            return RecordInfo.model_validate(existing)
    record = PassportRecord(device_id=device.id, request_fingerprint=checksum, **data.model_dump())
    session.add(record)
    await session.flush()
    await session.refresh(record)
    return RecordInfo.model_validate(record)


async def remove_record(session: AsyncSession, device: Device, record_id: UUID) -> None:
    record = await session.scalar(
        select(PassportRecord).where(
            PassportRecord.device_id == device.id, PassportRecord.id == record_id
        )
    )
    if record is None:
        raise HTTPException(status_code=404)
    await session.delete(record)
