"""Persist application profiles for trusted OIDC identities."""

import sqlalchemy as sa

from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_profiles",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("identity_issuer", sa.String(length=512), nullable=False),
        sa.Column("identity_subject", sa.String(length=255), nullable=False),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("display_name", sa.String(length=120), nullable=False),
        sa.Column("preferred_language", sa.String(length=2), server_default="en", nullable=False),
        sa.Column("account_status", sa.String(length=16), server_default="active", nullable=False),
        sa.Column("identity_claims_iat", sa.BigInteger(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "preferred_language IN ('en', 'ta', 'si')", name=op.f("ck_user_profiles_language")
        ),
        sa.CheckConstraint(
            "account_status IN ('active', 'disabled')", name=op.f("ck_user_profiles_status")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_user_profiles")),
        sa.UniqueConstraint(
            "identity_issuer",
            "identity_subject",
            name=op.f("uq_user_profiles_identity_issuer_identity_subject"),
        ),
        schema="fixora",
    )


def downgrade() -> None:
    op.drop_table("user_profiles", schema="fixora")
