"""Application-controlled lookup, independent of the provider audio release policy."""

import asyncio
from datetime import UTC, datetime

from fastapi.encoders import jsonable_encoder
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.knowledge.contracts import Search
from app.knowledge.retrieval import outcome, search
from app.models.device import Device
from app.models.live import LiveRepairSession
from app.services.live import active_owner


async def owned_context(session: AsyncSession, grant, connection_id):
    from sqlalchemy import select

    if not await active_owner(session, grant.owner_id):
        return None
    current = (
        await session.execute(
            select(LiveRepairSession, Device)
            .join_from(LiveRepairSession, Device, LiveRepairSession.device_id == Device.id)
            .where(
                LiveRepairSession.id == grant.session_id,
                LiveRepairSession.owner_id == grant.owner_id,
                Device.owner_id == grant.owner_id,
                LiveRepairSession.connection_id == connection_id,
                LiveRepairSession.status == "active",
                LiveRepairSession.ai_consent.is_(True),
                LiveRepairSession.expires_at > datetime.now(UTC),
            )
        )
    ).first()
    if not current or grant.authorization_expires_at <= datetime.now(UTC):
        return None
    return current


async def search_repair_knowledge(database, grant, connection_id, settings, transcript: str):
    """The application passes only final ASR text. The caller cannot set user or device IDs."""
    async with asyncio.timeout(settings.knowledge_query_timeout):
        async with database.sessions() as session, session.begin():
            context = await owned_context(session, grant, connection_id)
            if not context:
                return None
            live, device = context
            request = Search(
                device_id=device.id, query=transcript, language=live.ai_language or "en"
            )
            result = await search(session, device, request, settings, spoken=True)
            return result


class ConversationEvidence:
    def __init__(self, socket):
        self.socket = socket
        self.task = None
        self.last_started = None

    def submit(self, transcript: str):
        if not isinstance(transcript, str) or not 2 <= len(transcript.strip()) <= 512:
            return
        self.cancel()
        now = asyncio.get_running_loop().time()
        if self.last_started is not None and now - self.last_started < 1:
            return
        self.last_started = now
        self.task = asyncio.create_task(self.deliver(transcript))

    async def deliver(self, transcript):
        connection = self.socket
        provider = connection.provider
        if not provider or not connection.authorized_active():
            return
        try:
            result = await search_repair_knowledge(
                connection.database,
                connection.grant,
                connection.connection_id,
                connection.settings,
                transcript,
            )
        except ValidationError:
            return
        except (TimeoutError, SQLAlchemyError, RuntimeError, ValueError, OSError):
            result = outcome(connection.info, "unavailable", connection.info.ai_language or "en")
        except Exception:
            # Never emit or log an exception containing user speech or a provider response.
            result = outcome(connection.info, "unavailable", connection.info.ai_language or "en")
        if result and connection.provider is provider and connection.authorized_active():
            await connection.send(
                {"type": "knowledge_result", "result": jsonable_encoder(result)}, active_only=True
            )

    def cancel(self):
        if self.task and not self.task.done():
            self.task.cancel()

    async def close(self):
        self.cancel()
        if self.task is not None:
            await asyncio.gather(self.task, return_exceptions=True)
            self.task = None
