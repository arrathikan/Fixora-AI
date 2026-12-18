from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.device import Device, DeviceModel, PassportRecord
from app.schemas.devices import ModelMatch


async def owned_device(session: AsyncSession, owner_id: UUID, device_id: UUID) -> Device | None:
    return await session.scalar(
        select(Device).where(Device.owner_id == owner_id, Device.id == device_id)
    )


async def device_page(session: AsyncSession, owner_id: UUID, limit: int, offset: int):
    query = select(Device).where(Device.owner_id == owner_id)
    total = await session.scalar(
        select(func.count()).select_from(Device).where(Device.owner_id == owner_id)
    )
    rows = (
        await session.scalars(
            query.order_by(Device.created_at.desc(), Device.id.desc()).limit(limit).offset(offset)
        )
    ).all()
    return rows, total or 0


async def record_page(session: AsyncSession, device_id: UUID, limit: int, offset: int):
    query = select(PassportRecord).where(PassportRecord.device_id == device_id)
    total = await session.scalar(
        select(func.count())
        .select_from(PassportRecord)
        .where(PassportRecord.device_id == device_id)
    )
    rows = (
        await session.scalars(
            query.order_by(
                PassportRecord.occurred_on.desc(),
                PassportRecord.created_at.desc(),
                PassportRecord.id.desc(),
            )
            .limit(limit)
            .offset(offset)
        )
    ).all()
    return rows, total or 0


async def model_match(session: AsyncSession, device: Device) -> ModelMatch:
    matches = (
        await session.scalars(
            select(DeviceModel).where(
                DeviceModel.category == device.category,
                func.lower(DeviceModel.manufacturer) == func.lower(device.manufacturer),
                func.lower(DeviceModel.model) == func.lower(device.model),
            )
        )
    ).all()
    if device.variant is None and any(model.variant is not None for model in matches):
        return "ambiguous"
    variant = device.variant.lower() if device.variant else None
    for model in matches:
        candidate = model.variant.lower() if model.variant else None
        if candidate == variant:
            return "matched" if model.review_status == "reviewed" else "withdrawn"
    return "unreviewed"
