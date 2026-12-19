from datetime import date, datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class DeviceModel(Base):
    """Reviewed model identities maintained by the migration owner."""

    __tablename__ = "device_model_registry"
    __table_args__ = (
        CheckConstraint(
            "category IN ('monitor', 'printer', 'computer', 'phone', "
            "'tablet', 'appliance', 'other')",
            name="category",
        ),
        CheckConstraint("review_status IN ('reviewed', 'withdrawn')", name="review_status"),
        CheckConstraint(
            "manufacturer = btrim(manufacturer) AND length(manufacturer) > 0 "
            "AND model = btrim(model) AND length(model) > 0 "
            "AND (variant IS NULL OR (variant = btrim(variant) AND length(variant) > 0))",
            name="identity_text",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    category: Mapped[str] = mapped_column(String(16), nullable=False)
    manufacturer: Mapped[str] = mapped_column(String(100), nullable=False)
    model: Mapped[str] = mapped_column(String(120), nullable=False)
    variant: Mapped[str | None] = mapped_column(String(120))
    review_status: Mapped[str] = mapped_column(String(16), nullable=False)


Index(
    "uq_device_model_registry_identity",
    DeviceModel.category,
    func.lower(DeviceModel.manufacturer),
    func.lower(DeviceModel.model),
    func.coalesce(func.lower(DeviceModel.variant), ""),
    unique=True,
)


class Device(Base):
    __tablename__ = "devices"
    __table_args__ = (
        CheckConstraint(
            "category IN ('monitor', 'printer', 'computer', 'phone', "
            "'tablet', 'appliance', 'other')",
            name="category",
        ),
        CheckConstraint(
            "(client_request_id IS NULL) = (request_fingerprint IS NULL)", name="request_pair"
        ),
        UniqueConstraint("owner_id", "client_request_id"),
        UniqueConstraint("id", "owner_id", name="uq_devices_id_owner"),
        Index("ix_devices_owner_created", "owner_id", "created_at", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    owner_id: Mapped[UUID] = mapped_column(
        ForeignKey("fixora.user_profiles.id", ondelete="CASCADE"), nullable=False
    )
    category: Mapped[str] = mapped_column(String(16), nullable=False)
    manufacturer: Mapped[str] = mapped_column(String(100), nullable=False)
    model: Mapped[str] = mapped_column(String(120), nullable=False)
    variant: Mapped[str | None] = mapped_column(String(120))
    nickname: Mapped[str | None] = mapped_column(String(120))
    purchase_date: Mapped[date | None] = mapped_column(Date())
    client_request_id: Mapped[UUID | None]
    request_fingerprint: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class PassportRecord(Base):
    __tablename__ = "passport_records"
    __table_args__ = (
        CheckConstraint("kind IN ('maintenance', 'repair', 'observation')", name="kind"),
        CheckConstraint("source = 'owner_reported'", name="source"),
        CheckConstraint(
            "(client_request_id IS NULL) = (request_fingerprint IS NULL)", name="request_pair"
        ),
        UniqueConstraint("device_id", "client_request_id"),
        Index("ix_passport_records_device_history", "device_id", "occurred_on", "created_at", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    device_id: Mapped[UUID] = mapped_column(
        ForeignKey("fixora.devices.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    source: Mapped[str] = mapped_column(String(16), server_default="owner_reported", nullable=False)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    notes: Mapped[str | None] = mapped_column(String(1000))
    occurred_on: Mapped[date] = mapped_column(Date(), nullable=False)
    client_request_id: Mapped[UUID | None]
    request_fingerprint: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
