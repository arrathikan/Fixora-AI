from dataclasses import dataclass
from uuid import UUID

from app.live.tickets import TicketStore
from app.schemas.live import LiveStatus


@dataclass
class ConnectionState:
    status: LiveStatus
    changed: bool = False


class LiveRuntime:
    """Process-local connection admission and immediate REST-to-socket state signals."""

    def __init__(self, max_connections: int, ticket_seconds: int) -> None:
        self.max_connections = max_connections
        self.count = 0
        self.tickets = TicketStore(ticket_seconds)
        self.connections: dict[UUID, ConnectionState] = {}

    def acquire(self) -> bool:
        if self.count >= self.max_connections:
            return False
        self.count += 1
        return True

    def release(self) -> None:
        self.count -= 1

    def notify(self, session_id: UUID, status: LiveStatus) -> None:
        state = self.connections.get(session_id)
        if state is not None:
            state.status = status
            state.changed = True
