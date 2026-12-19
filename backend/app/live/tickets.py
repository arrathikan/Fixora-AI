from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from secrets import token_urlsafe
from uuid import UUID

from app.schemas.live import ClientPlatform


class TicketCapacityExceeded(Exception):
    """The process cannot safely track additional tickets."""


@dataclass(frozen=True)
class TicketGrant:
    session_id: UUID
    owner_id: UUID
    platform: ClientPlatform
    expires_at: datetime
    authorization_expires_at: datetime


class TicketStore:
    """Bounded, single-loop ticket store. Only ticket digests are retained."""

    def __init__(self, ttl_seconds: int, limit: int = 1024):
        self.ttl_seconds = ttl_seconds
        self.limit = limit
        self._entries: dict[bytes, TicketGrant] = {}

    def issue(
        self,
        session_id: UUID,
        owner_id: UUID,
        platform: ClientPlatform,
        authorization_expires_at: datetime,
        session_expires_at: datetime,
        now: datetime | None = None,
    ) -> tuple[str, TicketGrant]:
        now = now or datetime.now(UTC)
        expires_at = min(
            now + timedelta(seconds=self.ttl_seconds), authorization_expires_at, session_expires_at
        )
        if expires_at <= now:
            raise ValueError("Authorization has expired")
        self._entries = {
            digest: grant
            for digest, grant in self._entries.items()
            if grant.expires_at > now and grant.session_id != session_id
        }
        if len(self._entries) >= self.limit:
            raise TicketCapacityExceeded
        token = token_urlsafe(32)
        grant = TicketGrant(session_id, owner_id, platform, expires_at, authorization_expires_at)
        self._entries[sha256(token.encode()).digest()] = grant
        return token, grant

    def consume(self, token: str, now: datetime | None = None) -> TicketGrant | None:
        if not isinstance(token, str) or len(token) != 43 or not token.isascii():
            return None
        now = now or datetime.now(UTC)
        grant = self._entries.pop(sha256(token.encode()).digest(), None)
        if grant is None or grant.expires_at <= now or grant.authorization_expires_at <= now:
            return None
        return grant

    def revoke(self, session_id: UUID) -> None:
        self._entries = {
            digest: grant
            for digest, grant in self._entries.items()
            if grant.session_id != session_id
        }
