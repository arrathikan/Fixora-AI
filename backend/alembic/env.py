import asyncio
from logging.config import fileConfig

from sqlalchemy import Connection
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from alembic import context
from app.db.base import APPLICATION_SCHEMA, MIGRATION_SCHEMA, Base
from app.db.config import MigrationSettings
from app.knowledge.tables import tables as knowledge_tables  # noqa: F401
from app.models.device import Device as Device
from app.models.device import DeviceModel as DeviceModel
from app.models.device import PassportRecord as PassportRecord
from app.models.live import AiDailyReservation as AiDailyReservation
from app.models.live import LiveRepairSession as LiveRepairSession
from app.models.user import UserProfile as UserProfile

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

settings = MigrationSettings()
config.attributes["runtime_role"] = settings.runtime_role


def include_name(name, type_, parent_names):
    return type_ != "schema" or name == APPLICATION_SCHEMA


def run_migrations(connection: Connection | None = None) -> None:
    context.configure(
        connection=connection,
        dialect_name="postgresql",
        target_metadata=Base.metadata,
        version_table_schema=MIGRATION_SCHEMA,
        include_schemas=True,
        include_name=include_name,
        literal_binds=connection is None,
    )
    with context.begin_transaction():
        context.run_migrations()


async def run_online() -> None:
    engine = create_async_engine(
        settings.url(),
        connect_args={"connect_timeout": settings.connect_timeout},
        poolclass=NullPool,
        hide_parameters=True,
    )
    try:
        async with engine.connect() as connection:
            await connection.run_sync(run_migrations)
    finally:
        await engine.dispose()


if context.is_offline_mode():
    run_migrations()
else:
    asyncio.run(run_online())
