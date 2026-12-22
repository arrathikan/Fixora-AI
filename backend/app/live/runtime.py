from dataclasses import dataclass
from uuid import UUID

from app.live.tickets import TicketStore
from app.schemas.live import LiveStatus


@dataclass
class ConnectionState:
    status: LiveStatus
    changed: bool = False
    pause_pending: bool = False


class LiveRuntime:
    """Process-local connection admission and immediate REST-to-socket state signals."""

    def __init__(
        self, max_connections: int, ticket_seconds: int, max_ai_connections: int = 4
    ) -> None:
        self.max_connections = max_connections
        self.count = 0
        self.max_ai_connections = max_ai_connections
        self.ai_count = 0
        self.tickets = TicketStore(ticket_seconds)
        self.connections: dict[UUID, ConnectionState] = {}

    def acquire(self) -> bool:
        if self.count >= self.max_connections:
            return False
        self.count += 1
        return True

    def release(self) -> None:
        self.count -= 1

    def acquire_ai(self) -> bool:
        if self.ai_count >= self.max_ai_connections:
            return False
        self.ai_count += 1
        return True

    def release_ai(self) -> None:
        self.ai_count -= 1

    def notify(self, session_id: UUID, status: LiveStatus) -> None:
        state = self.connections.get(session_id)
        if state is not None:
            state.status = status
            if status == "paused":
                state.pause_pending = True
            state.changed = True
