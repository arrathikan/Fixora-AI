from typing import Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL

from app.core.config import BACKEND_ROOT

POSTGRES_NAME = r"^[a-z_][a-z0-9_]{0,62}$"


class ConnectionSettings(BaseSettings):
    model_config = SettingsConfigDict(hide_input_in_errors=True)

    host: str = Field(default="127.0.0.1", pattern=r"^[a-zA-Z0-9.:-]+$")
    port: int = Field(default=5435, ge=1, le=65535)
    database: str = Field(default="fixora_ai", pattern=POSTGRES_NAME)
    user: str = Field(pattern=POSTGRES_NAME)
    password: SecretStr | None = Field(default=None, min_length=1)
    connect_timeout: int = Field(default=3, ge=2, le=60)
    sslmode: Literal["disable", "allow", "prefer", "require", "verify-ca", "verify-full"] = "prefer"

    @field_validator("password")
    @classmethod
    def validate_password(cls, password: SecretStr | None) -> SecretStr | None:
        if password and "\0" in password.get_secret_value():
            raise ValueError("Database passwords cannot contain NUL")
        return password

    def url(self) -> URL:
        if self.password is None:
            raise ValueError("Database password is required to connect")
        return URL.create(
            "postgresql+psycopg",
            username=self.user,
            password=self.password.get_secret_value(),
            host=self.host,
            port=self.port,
            database=self.database,
            query={"sslmode": self.sslmode},
        )


class DatabaseSettings(ConnectionSettings):
    model_config = SettingsConfigDict(
        env_prefix="FIXORA_DB_", env_file=BACKEND_ROOT / ".env.database"
    )

    user: str = Field(default="fixora_app", pattern=POSTGRES_NAME)
    pool_size: int = Field(default=3, ge=1, le=20)
    max_overflow: int = Field(default=2, ge=0, le=20)
    pool_timeout: float = Field(default=3, gt=0, le=60)
    readiness_timeout: float = Field(default=2, gt=0, le=10)


class MigrationSettings(ConnectionSettings):
    model_config = SettingsConfigDict(
        env_prefix="FIXORA_MIGRATION_DB_", env_file=BACKEND_ROOT / ".env.migrations"
    )

    user: str = Field(default="fixora_migrator", pattern=POSTGRES_NAME)
    runtime_role: str = Field(default="fixora_app", pattern=POSTGRES_NAME)

    @model_validator(mode="after")
    def separate_roles(self) -> "MigrationSettings":
        if self.runtime_role == self.user:
            raise ValueError("Migration and runtime roles must be different")
        return self
