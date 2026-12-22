from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.tokens import Identity
from app.core.config import Settings
from app.db.session import Database
from app.live.tickets import TicketGrant
from app.models.live import (
    NONTERMINAL_STATUSES,
    TERMINAL_STATUSES,
    AiDailyReservation,
    LiveRepairSession,
)
from app.models.user import UserProfile
from app.repositories.devices import model_match, record_page
from app.schemas.live import SessionCreate, SessionInfo, SessionList
from app.services.devices import require_device

CONNECTED = ("active", "paused")
PENDING = ("created", "connecting", "disconnected", "reconnecting")


def platform_allowed(platform: str, identity: Identity) -> bool:
    return identity.client_id == ("fixora-web" if platform == "web" else "fixora-mobile")


def terminal_values(now: datetime, status: str, reason: str) -> dict:
    return dict(
        status=status,
        ended_at=now,
        termination_reason=reason,
        connection_id=None,
        updated_at=now,
        last_seen_at=now,
    )


async def reap_stale(
    session: AsyncSession,
    settings: Settings,
    owner_id: UUID | None = None,
    now: datetime | None = None,
) -> None:
    """All updates have current-state predicates, safe against concurrent heartbeat writes."""
    now = now or datetime.now(UTC)
    live = update(LiveRepairSession).where(LiveRepairSession.status.in_(NONTERMINAL_STATUSES))
    if owner_id is not None:
        live = live.where(LiveRepairSession.owner_id == owner_id)
    await session.execute(
        live.where(LiveRepairSession.expires_at <= now).values(
            **terminal_values(now, "expired", "duration_limit")
        )
    )
    reconnect_deadline = now - timedelta(seconds=settings.live_reconnect_timeout_seconds)
    await session.execute(
        live.where(
            LiveRepairSession.status.in_(PENDING),
            LiveRepairSession.last_seen_at < reconnect_deadline,
        ).values(**terminal_values(now, "expired", "connection_timeout"))
    )
    heartbeat_deadline = now - timedelta(seconds=settings.live_heartbeat_timeout_seconds)
    # Grace starts at the last contact, never at an arbitrarily late sweep after process restart.
    await session.execute(
        live.where(
            LiveRepairSession.status.in_(CONNECTED),
            LiveRepairSession.last_seen_at < heartbeat_deadline,
        ).values(status="disconnected", connection_id=None, updated_at=now)
    )
    await session.execute(
        live.where(
            LiveRepairSession.status == "disconnected",
            LiveRepairSession.last_seen_at < reconnect_deadline,
        ).values(**terminal_values(now, "expired", "connection_timeout"))
    )


async def sweep(database: Database, settings: Settings) -> None:
    async with database.sessions() as session, session.begin():
        await reap_stale(session, settings)


async def require_session(
    session: AsyncSession, owner_id: UUID, session_id: UUID
) -> LiveRepairSession:
    item = await session.scalar(
        select(LiveRepairSession)
        .where(
            LiveRepairSession.id == session_id,
            LiveRepairSession.owner_id == owner_id,
        )
        .with_for_update()
    )
    if item is None:
        raise HTTPException(status_code=404)
    return item


async def create_session(
    session: AsyncSession,
    owner_id: UUID,
    identity: Identity,
    data: SessionCreate,
    settings: Settings,
) -> SessionInfo:
    if not platform_allowed(data.client_platform, identity):
        raise HTTPException(status_code=403)
    await require_device(session, owner_id, data.device_id)
    now = datetime.now(UTC)
    await reap_stale(session, settings, owner_id, now)
    existing = await session.scalar(
        select(LiveRepairSession.id).where(
            LiveRepairSession.owner_id == owner_id,
            LiveRepairSession.status.in_(NONTERMINAL_STATUSES),
        )
    )
    if existing is not None:
        raise HTTPException(status_code=409)
    duration = settings.live_session_max_seconds
    language = None
    if data.ai_consent:
        duration = min(duration, settings.gemini_live_max_seconds)
        language = (
            data.ai_language
            or await session.scalar(
                select(UserProfile.preferred_language).where(UserProfile.id == owner_id)
            )
            or "en"
        )
        await reserve_ai_time(session, owner_id, now, duration, settings)
    item = LiveRepairSession(
        owner_id=owner_id,
        **data.model_dump(exclude={"ai_language"}),
        ai_language=language,
        ai_provider="openrouter" if data.ai_consent else None,
        ai_model=settings.gemini_live_model if data.ai_consent else None,
        started_at=now,
        expires_at=now + timedelta(seconds=duration),
        last_seen_at=now,
    )
    session.add(item)
    await session.flush()
    await session.refresh(item)
    return SessionInfo.model_validate(item)


async def reserve_ai_time(
    session: AsyncSession, owner_id: UUID, now: datetime, duration: int, settings: Settings
) -> None:
    """Reserve the full time allowance atomically under the existing owner lock."""
    day = now.date()
    reservation = await session.get(AiDailyReservation, (owner_id, day), with_for_update=True)
    if reservation is None:
        reservation = AiDailyReservation(owner_id=owner_id, day=day, reserved_seconds=0)
        session.add(reservation)
    if reservation.reserved_seconds + duration > settings.gemini_live_daily_seconds:
        raise HTTPException(status_code=429)
    reservation.reserved_seconds += duration


async def open_ai_context(
    database: Database, grant: TicketGrant, connection_id: UUID, settings: Settings
) -> tuple[dict, tuple[int, int, int]]:
    """Recheck authorization, consume a bounded connection attempt, and read owned context."""
    async with database.sessions() as session, session.begin():
        if not await active_owner(session, grant.owner_id):
            raise HTTPException(status_code=403)
        item = await require_session(session, grant.owner_id, grant.session_id)
        now = datetime.now(UTC)
        if (
            not item.ai_consent
            or item.status != "active"
            or item.connection_id != connection_id
            or grant.authorization_expires_at <= now
            or item.expires_at <= now
        ):
            raise HTTPException(status_code=403)
        if (
            item.ai_connections >= settings.gemini_live_max_provider_connections
            or item.ai_total_tokens >= settings.gemini_live_max_total_tokens
        ):
            raise HTTPException(status_code=429)
        device = await require_device(session, grant.owner_id, item.device_id)
        history, total = await record_page(session, device.id, 5, 0)
        item.ai_connections += 1
        # Account identifiers, nickname/free-form repair notes and other devices are excluded.
        context = {
            "language": item.ai_language,
            "category": device.category,
            "reported_manufacturer": device.manufacturer,
            "reported_model": device.model,
            "reported_variant": device.variant,
            "registry_match": await model_match(session, device),
            "reported_history_count": total,
            "recent_owner_reported_history": [
                {"kind": record.kind, "date": record.occurred_on.isoformat()} for record in history
            ],
        }
        return context, (item.ai_input_tokens, item.ai_output_tokens, item.ai_total_tokens)


async def record_ai_usage(
    database: Database,
    grant: TicketGrant,
    connection_id: UUID,
    counts: tuple[int, int, int],
) -> None:
    """Persist numerical provider totals only, never utterances or provider session IDs."""
    async with database.sessions() as session, session.begin():
        await session.execute(
            update(LiveRepairSession)
            .where(
                LiveRepairSession.id == grant.session_id,
                LiveRepairSession.owner_id == grant.owner_id,
                LiveRepairSession.connection_id == connection_id,
                LiveRepairSession.ai_consent.is_(True),
            )
            .values(
                ai_input_tokens=LiveRepairSession.ai_input_tokens + counts[0],
                ai_output_tokens=LiveRepairSession.ai_output_tokens + counts[1],
                ai_total_tokens=LiveRepairSession.ai_total_tokens + counts[2],
            )
        )


async def list_sessions(
    session: AsyncSession,
    owner_id: UUID,
    settings: Settings,
    limit: int,
    offset: int,
    device_id: UUID | None,
) -> SessionList:
    if device_id is not None:
        await require_device(session, owner_id, device_id)
    await reap_stale(session, settings, owner_id)
    predicates = [LiveRepairSession.owner_id == owner_id]
    if device_id is not None:
        predicates.append(LiveRepairSession.device_id == device_id)
    total = (
        await session.scalar(select(func.count()).select_from(LiveRepairSession).where(*predicates))
        or 0
    )
    rows = (
        await session.scalars(
            select(LiveRepairSession)
            .where(*predicates)
            .order_by(
                LiveRepairSession.started_at.desc(),
                LiveRepairSession.id.desc(),
            )
            .limit(limit)
            .offset(offset)
        )
    ).all()
    return SessionList(
        items=[SessionInfo.model_validate(row) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


async def get_session_info(
    session: AsyncSession, owner_id: UUID, session_id: UUID, settings: Settings
) -> SessionInfo:
    await reap_stale(session, settings, owner_id)
    return SessionInfo.model_validate(await require_session(session, owner_id, session_id))


async def prepare_ticket(
    session: AsyncSession,
    owner_id: UUID,
    session_id: UUID,
    identity: Identity,
    settings: Settings,
) -> SessionInfo:
    await reap_stale(session, settings, owner_id)
    item = await require_session(session, owner_id, session_id)
    if not platform_allowed(item.client_platform, identity):
        raise HTTPException(status_code=403)
    if item.status not in PENDING or item.connection_id is not None:
        raise HTTPException(status_code=409)
    item.status = "reconnecting" if item.connected_at is not None else "connecting"
    # Issuing a replacement ticket doesn't extend the absolute deadline. The pending timeout
    # also remains measured from actual contact/creation, even if clients keep requesting tickets.
    await session.flush()
    await session.refresh(item)
    return SessionInfo.model_validate(item)


def transition(
    item: LiveRepairSession, action: str, now: datetime, reason: str = "user_ended"
) -> None:
    if action == "end":
        if item.status not in TERMINAL_STATUSES:
            for key, value in terminal_values(
                now, "cancelled" if reason == "cancelled" else "completed", reason
            ).items():
                setattr(item, key, value)
        return
    if item.status not in CONNECTED or item.connection_id is None:
        raise HTTPException(status_code=409)
    item.pause_requested = action == "pause"
    item.status = "paused" if item.pause_requested else "active"
    item.last_seen_at = now


async def change_session(
    session: AsyncSession,
    owner_id: UUID,
    session_id: UUID,
    action: str,
    settings: Settings,
    reason: str = "user_ended",
) -> SessionInfo:
    await reap_stale(session, settings, owner_id)
    item = await require_session(session, owner_id, session_id)
    transition(item, action, datetime.now(UTC), reason)
    await session.flush()
    await session.refresh(item)
    return SessionInfo.model_validate(item)


async def active_owner(session: AsyncSession, owner_id: UUID) -> bool:
    profile = await session.scalar(
        select(UserProfile).where(UserProfile.id == owner_id).with_for_update()
    )
    return profile is not None and profile.account_status == "active"


async def claim_connection(
    database: Database, grant: TicketGrant, connection_id: UUID, settings: Settings
) -> tuple[SessionInfo, bool]:
    async with database.sessions() as session, session.begin():
        if not await active_owner(session, grant.owner_id):
            raise HTTPException(status_code=403)
        now = datetime.now(UTC)
        await reap_stale(session, settings, grant.owner_id, now)
        item = await require_session(session, grant.owner_id, grant.session_id)
        if (
            item.client_platform != grant.platform
            or item.status not in ("connecting", "reconnecting")
            or item.expires_at <= now
            or grant.authorization_expires_at <= now
            or grant.expires_at <= now
        ):
            raise HTTPException(status_code=409)
        item.connection_id = connection_id
        item.status = "paused" if item.pause_requested else "active"
        item.last_seen_at = now
        reconnecting = item.connected_at is not None
        if item.connected_at is None:
            item.connected_at = now
        await session.flush()
        await session.refresh(item)
        return SessionInfo.model_validate(item), reconnecting


async def socket_state(
    database: Database,
    grant: TicketGrant,
    connection_id: UUID,
    settings: Settings,
    *,
    touch: bool = False,
    action: str | None = None,
) -> SessionInfo | None:
    async with database.sessions() as session, session.begin():
        owner_active = await active_owner(session, grant.owner_id)
        now = datetime.now(UTC)
        await reap_stale(session, settings, grant.owner_id, now)
        item = await session.scalar(
            select(LiveRepairSession)
            .where(
                LiveRepairSession.owner_id == grant.owner_id,
                LiveRepairSession.id == grant.session_id,
            )
            .with_for_update()
        )
        if item is None:
            return None
        if item.status in TERMINAL_STATUSES:
            return SessionInfo.model_validate(item)
        if item.connection_id != connection_id or item.status not in CONNECTED:
            return None
        if not owner_active:
            for key, value in terminal_values(now, "failed", "account_disabled").items():
                setattr(item, key, value)
        elif action is not None:
            transition(item, action, now)
        elif touch:
            item.last_seen_at = now
        await session.flush()
        await session.refresh(item)
        return SessionInfo.model_validate(item)


async def release_connection(database: Database, session_id: UUID, connection_id: UUID) -> None:
    """A disappearing old socket must never overwrite a later connection or terminal row."""
    now = datetime.now(UTC)
    async with database.sessions() as session, session.begin():
        await session.execute(
            update(LiveRepairSession)
            .where(
                LiveRepairSession.id == session_id,
                LiveRepairSession.connection_id == connection_id,
                LiveRepairSession.status.in_(CONNECTED),
            )
            .values(status="disconnected", connection_id=None, last_seen_at=now, updated_at=now)
        )
