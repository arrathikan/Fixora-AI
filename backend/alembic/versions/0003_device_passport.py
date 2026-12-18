"""Persist owner-scoped devices, reviewed model identities and passport records."""

import sqlalchemy as sa

from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "device_model_registry",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("category", sa.String(16), nullable=False),
        sa.Column("manufacturer", sa.String(100), nullable=False),
        sa.Column("model", sa.String(120), nullable=False),
        sa.Column("variant", sa.String(120)),
        sa.Column("review_status", sa.String(16), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_device_model_registry"),
        sa.CheckConstraint(
            "category IN ('monitor', 'printer', 'computer', 'phone', "
            "'tablet', 'appliance', 'other')",
            name=op.f("ck_device_model_registry_category"),
        ),
        sa.CheckConstraint(
            "review_status IN ('reviewed', 'withdrawn')",
            name=op.f("ck_device_model_registry_review_status"),
        ),
        sa.CheckConstraint(
            "manufacturer = btrim(manufacturer) AND length(manufacturer) > 0 "
            "AND model = btrim(model) AND length(model) > 0 "
            "AND (variant IS NULL OR (variant = btrim(variant) AND length(variant) > 0))",
            name=op.f("ck_device_model_registry_identity_text"),
        ),
        schema="fixora",
    )
    op.create_index(
        "uq_device_model_registry_identity",
        "device_model_registry",
        [
            "category",
            sa.text("lower(manufacturer)"),
            sa.text("lower(model)"),
            sa.text("coalesce(lower(variant), '')"),
        ],
        unique=True,
        schema="fixora",
    )
    role = op.get_context().dialect.identifier_preparer.quote_identifier(
        op.get_context().config.attributes["runtime_role"]
    )
    op.execute(f"REVOKE INSERT, UPDATE, DELETE ON fixora.device_model_registry FROM {role}")

    op.create_table(
        "devices",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("category", sa.String(16), nullable=False),
        sa.Column("manufacturer", sa.String(100), nullable=False),
        sa.Column("model", sa.String(120), nullable=False),
        sa.Column("variant", sa.String(120)),
        sa.Column("nickname", sa.String(120)),
        sa.Column("purchase_date", sa.Date()),
        sa.Column("client_request_id", sa.Uuid()),
        sa.Column("request_fingerprint", sa.String(64)),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id", name="pk_devices"),
        sa.ForeignKeyConstraint(
            ["owner_id"],
            ["fixora.user_profiles.id"],
            ondelete="CASCADE",
            name="fk_devices_owner_id_user_profiles",
        ),
        sa.UniqueConstraint(
            "owner_id", "client_request_id", name="uq_devices_owner_id_client_request_id"
        ),
        sa.CheckConstraint(
            "category IN ('monitor', 'printer', 'computer', 'phone', "
            "'tablet', 'appliance', 'other')",
            name=op.f("ck_devices_category"),
        ),
        sa.CheckConstraint(
            "(client_request_id IS NULL) = (request_fingerprint IS NULL)",
            name=op.f("ck_devices_request_pair"),
        ),
        schema="fixora",
    )
    op.create_index(
        "ix_devices_owner_created", "devices", ["owner_id", "created_at", "id"], schema="fixora"
    )

    op.create_table(
        "passport_records",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("device_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("source", sa.String(16), server_default="owner_reported", nullable=False),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("notes", sa.String(1000)),
        sa.Column("occurred_on", sa.Date(), nullable=False),
        sa.Column("client_request_id", sa.Uuid()),
        sa.Column("request_fingerprint", sa.String(64)),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id", name="pk_passport_records"),
        sa.ForeignKeyConstraint(
            ["device_id"],
            ["fixora.devices.id"],
            ondelete="CASCADE",
            name="fk_passport_records_device_id_devices",
        ),
        sa.UniqueConstraint(
            "device_id", "client_request_id", name="uq_passport_records_device_id_client_request_id"
        ),
        sa.CheckConstraint(
            "kind IN ('maintenance', 'repair', 'observation')",
            name=op.f("ck_passport_records_kind"),
        ),
        sa.CheckConstraint("source = 'owner_reported'", name=op.f("ck_passport_records_source")),
        sa.CheckConstraint(
            "(client_request_id IS NULL) = (request_fingerprint IS NULL)",
            name=op.f("ck_passport_records_request_pair"),
        ),
        schema="fixora",
    )
    op.create_index(
        "ix_passport_records_device_history",
        "passport_records",
        ["device_id", "occurred_on", "created_at", "id"],
        schema="fixora",
    )


def downgrade() -> None:
    op.drop_table("passport_records", schema="fixora")
    op.drop_table("devices", schema="fixora")
    op.drop_table("device_model_registry", schema="fixora")
