"""Persist owned live media sessions without storing audio or images."""

import sqlalchemy as sa

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None

NONTERMINAL = (
    "status IN ('created', 'connecting', 'active', 'paused', 'disconnected', 'reconnecting')"
)
ALL_STATUS = (
    "status IN ('created', 'connecting', 'active', 'paused', 'disconnected', 'reconnecting', "
    "'completed', 'cancelled', 'failed', 'expired')"
)


def upgrade() -> None:
    op.create_unique_constraint(
        "uq_devices_id_owner", "devices", ["id", "owner_id"], schema="fixora"
    )
    op.create_table(
        "live_repair_sessions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("device_id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("client_platform", sa.String(8), nullable=False),
        sa.Column("camera_consent", sa.Boolean(), nullable=False),
        sa.Column("microphone_consent", sa.Boolean(), nullable=False),
        sa.Column("pause_requested", sa.Boolean(), nullable=False),
        sa.Column("connection_id", sa.Uuid()),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("connected_at", sa.DateTime(timezone=True)),
        sa.Column("ended_at", sa.DateTime(timezone=True)),
        sa.Column("termination_reason", sa.String(32)),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id", name="pk_live_repair_sessions"),
        sa.ForeignKeyConstraint(
            ["device_id", "owner_id"],
            ["fixora.devices.id", "fixora.devices.owner_id"],
            ondelete="CASCADE",
            name="fk_live_session_owned_device",
        ),
        sa.CheckConstraint(ALL_STATUS, name=op.f("ck_live_repair_sessions_status")),
        sa.CheckConstraint(
            "client_platform IN ('web', 'ios', 'android')",
            name=op.f("ck_live_repair_sessions_platform"),
        ),
        sa.CheckConstraint(
            "camera_consent OR microphone_consent", name=op.f("ck_live_repair_sessions_consent")
        ),
        sa.CheckConstraint(
            "expires_at > started_at", name=op.f("ck_live_repair_sessions_session_deadline")
        ),
        sa.CheckConstraint(
            f"(({NONTERMINAL}) AND ended_at IS NULL AND termination_reason IS NULL) OR "
            f"(NOT ({NONTERMINAL}) AND ended_at IS NOT NULL AND termination_reason IS NOT NULL)",
            name=op.f("ck_live_repair_sessions_termination_state"),
        ),
        sa.CheckConstraint(
            "(connection_id IS NOT NULL) = (status IN ('active', 'paused'))",
            name=op.f("ck_live_repair_sessions_connection_state"),
        ),
        schema="fixora",
    )
    op.create_index(
        "uq_live_sessions_active_owner",
        "live_repair_sessions",
        ["owner_id"],
        unique=True,
        postgresql_where=sa.text(NONTERMINAL),
        schema="fixora",
    )
    op.create_index(
        "ix_live_sessions_owner_started",
        "live_repair_sessions",
        ["owner_id", "started_at", "id"],
        schema="fixora",
    )
    op.create_index(
        "ix_live_sessions_device_started",
        "live_repair_sessions",
        ["device_id", "started_at", "id"],
        schema="fixora",
    )
    op.create_index(
        "ix_live_sessions_stale",
        "live_repair_sessions",
        ["status", "last_seen_at"],
        schema="fixora",
    )


def downgrade() -> None:
    op.drop_table("live_repair_sessions", schema="fixora")
    op.drop_constraint("uq_devices_id_owner", "devices", type_="unique", schema="fixora")
