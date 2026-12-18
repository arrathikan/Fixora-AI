from sqlalchemy import MetaData
from sqlalchemy.orm import DeclarativeBase

APPLICATION_SCHEMA = "fixora"
MIGRATION_SCHEMA = "fixora_migrations"


class Base(DeclarativeBase):
    metadata = MetaData(
        schema=APPLICATION_SCHEMA,
        naming_convention={
            "ix": "ix_%(column_0_label)s",
            "uq": "uq_%(table_name)s_%(column_0_N_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
            "fk": "fk_%(table_name)s_%(column_0_N_name)s_%(referred_table_name)s",
            "pk": "pk_%(table_name)s",
        },
    )
