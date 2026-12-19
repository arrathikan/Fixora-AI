from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKeyConstraint,
    Index,
    String,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

NONTERMINAL_STATUSES = ("created", "connecting", "active", "paused", "disconnected", "reconnecting")
TERMINAL_STATUSES = ("completed", "cancelled", "failed", "expired")
NONTERMINAL_SQL = "status IN (" + ", ".join(repr(s) for s in NONTERMINAL_STATUSES) + ")"
ALL_STATUS_SQL = (
    "status IN (" + ", ".join(repr(s) for s in NONTERMINAL_STATUSES + TERMINAL_STATUSES) + ")"
)


class LiveRepairSession(Base):
    __tablename__ = "live_repair_sessions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["device_id", "owner_id"],
            ["fixora.devices.id", "fixora.devices.owner_id"],
            ondelete="CASCADE",
            name="fk_live_session_owned_device",
        ),
        CheckConstraint(ALL_STATUS_SQL, name="status"),
        CheckConstraint("client_platform IN ('web', 'ios', 'android')", name="platform"),
        CheckConstraint("camera_consent OR microphone_consent", name="consent"),
        CheckConstraint("expires_at > started_at", name="session_deadline"),
        CheckConstraint(
            f"(({NONTERMINAL_SQL}) AND ended_at IS NULL AND termination_reason IS NULL) OR "
            f"(NOT ({NONTERMINAL_SQL}) AND ended_at IS NOT NULL "
            "AND termination_reason IS NOT NULL)",
            name="termination_state",
        ),
        CheckConstraint(
            "(connection_id IS NOT NULL) = (status IN ('active', 'paused'))",
            name="connection_state",
        ),
        Index(
            "uq_live_sessions_active_owner",
            "owner_id",
            unique=True,
            postgresql_where=text(NONTERMINAL_SQL),
        ),
        Index("ix_live_sessions_owner_started", "owner_id", "started_at", "id"),
        Index("ix_live_sessions_device_started", "device_id", "started_at", "id"),
        Index("ix_live_sessions_stale", "status", "last_seen_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    device_id: Mapped[UUID] = mapped_column(nullable=False)
    owner_id: Mapped[UUID] = mapped_column(nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="created")
    client_platform: Mapped[str] = mapped_column(String(8), nullable=False)
    camera_consent: Mapped[bool] = mapped_column(Boolean(), nullable=False)
    microphone_consent: Mapped[bool] = mapped_column(Boolean(), nullable=False)
    pause_requested: Mapped[bool] = mapped_column(Boolean(), nullable=False, default=False)
    connection_id: Mapped[UUID | None]
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    connected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    termination_reason: Mapped[str | None] = mapped_column(String(32))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
