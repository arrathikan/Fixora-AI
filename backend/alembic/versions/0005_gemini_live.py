"""Store AI consent, model identity, bounded usage counters, and daily reservations."""

import sqlalchemy as sa

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

TABLE = "live_repair_sessions"
COLUMNS = (
    sa.Column("ai_consent", sa.Boolean(), nullable=False, server_default=sa.false()),
    sa.Column("ai_language", sa.String(2)),
    sa.Column("ai_provider", sa.String(32)),
    sa.Column("ai_model", sa.String(100)),
    sa.Column("ai_connections", sa.Integer(), nullable=False, server_default="0"),
    sa.Column("ai_input_tokens", sa.Integer(), nullable=False, server_default="0"),
    sa.Column("ai_output_tokens", sa.Integer(), nullable=False, server_default="0"),
    sa.Column("ai_total_tokens", sa.Integer(), nullable=False, server_default="0"),
)


def upgrade() -> None:
    for column in COLUMNS:
        op.add_column(TABLE, column, schema="fixora")
    op.create_check_constraint(
        op.f("ck_live_repair_sessions_ai_consent_metadata"),
        TABLE,
        "(ai_consent AND ai_language IN ('en', 'ta', 'si') AND ai_language IS NOT NULL "
        "AND ai_provider IS NOT NULL AND ai_model IS NOT NULL) OR "
        "(NOT ai_consent AND ai_language IS NULL AND ai_provider IS NULL AND ai_model IS NULL)",
        schema="fixora",
    )
    op.create_check_constraint(
        op.f("ck_live_repair_sessions_ai_counters"),
        TABLE,
        "ai_connections >= 0 AND ai_input_tokens >= 0 AND ai_output_tokens >= 0 "
        "AND ai_total_tokens >= 0",
        schema="fixora",
    )
    op.create_table(
        "ai_daily_reservations",
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("reserved_seconds", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["owner_id"],
            ["fixora.user_profiles.id"],
            ondelete="CASCADE",
            name="fk_ai_daily_reservations_owner_id_user_profiles",
        ),
        sa.PrimaryKeyConstraint("owner_id", "day", name="pk_ai_daily_reservations"),
        sa.CheckConstraint(
            "reserved_seconds >= 0", name=op.f("ck_ai_daily_reservations_reserved_seconds")
        ),
        schema="fixora",
    )


def downgrade() -> None:
    op.drop_table("ai_daily_reservations", schema="fixora")
    for constraint in ("ai_counters", "ai_consent_metadata"):
        op.drop_constraint(
            op.f(f"ck_live_repair_sessions_{constraint}"), TABLE, type_="check", schema="fixora"
        )
    for column in reversed(COLUMNS):
        op.drop_column(TABLE, column.name, schema="fixora")
