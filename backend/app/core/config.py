from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="FIXORA_", env_file=BACKEND_ROOT / ".env")

    app_name: str = Field(default="Fixora AI", min_length=1, max_length=80)
    app_version: str = Field(
        default="0.2.0",
        pattern=r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[\w.-]+)?(?:\+[\w.-]+)?$",
    )
    env: Literal["development", "test", "production"] = "development"
    host: str = Field(default="127.0.0.1", pattern=r"^[a-zA-Z0-9.:-]+$")
    port: int = Field(default=8000, ge=1, le=65535)
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"
    cors_origins: list[str] = Field(
        default_factory=lambda: ["http://localhost:3000", "http://127.0.0.1:3000"]
    )

    oidc_issuer: str = Field(default="http://localhost:8082/realms/fixora", max_length=512)
    oidc_jwks_url: str | None = Field(default=None, max_length=1024)
    oidc_jwks_ttl_seconds: int = Field(default=300, ge=10, le=3600)
    oidc_jwks_refresh_interval_seconds: int = Field(default=5, ge=1, le=60)
    auth_rate_limit_per_minute: int = Field(default=120, ge=1, le=100_000)
    auth_ip_rate_limit_per_minute: int = Field(default=600, ge=1, le=100_000)
    live_session_max_seconds: int = Field(default=1800, ge=10, le=7200)
    live_ticket_seconds: int = Field(default=30, ge=5, le=60)
    live_heartbeat_timeout_seconds: int = Field(default=30, ge=5, le=120)
    live_reconnect_timeout_seconds: int = Field(default=120, ge=10, le=600)
    live_max_connections: int = Field(default=32, ge=1, le=256)

    @field_validator("oidc_issuer", "oidc_jwks_url")
    @classmethod
    def validate_oidc_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        url = urlsplit(value)
        if (
            url.scheme not in {"http", "https"}
            or not url.hostname
            or url.username is not None
            or url.port == 0
            or url.query
            or url.fragment
            or value.endswith("/")
            or any(character.isspace() for character in value)
            or value != f"{url.scheme}://{url.netloc}{url.path}"
        ):
            raise ValueError("Use an absolute OIDC URL without credentials or trailing slash")
        return value

    @model_validator(mode="after")
    def validate_oidc_transport(self) -> "Settings":
        if self.env == "production" and (
            not self.oidc_issuer.startswith("https://")
            or not self.jwks_endpoint.startswith("https://")
        ):
            raise ValueError("Production OIDC requires HTTPS")
        if self.env == "production" and any(
            not origin.startswith("https://") for origin in self.cors_origins
        ):
            raise ValueError("Production CORS origins require HTTPS")
        if self.oidc_jwks_refresh_interval_seconds >= self.oidc_jwks_ttl_seconds:
            raise ValueError("JWKS refresh interval must be shorter than cache TTL")
        return self

    @property
    def jwks_endpoint(self) -> str:
        return self.oidc_jwks_url or (f"{self.oidc_issuer}/protocol/openid-connect/certs")

    @field_validator("app_name")
    @classmethod
    def validate_app_name(cls, value: str) -> str:
        name = value.strip()
        if not name:
            raise ValueError("Application name must contain visible text")
        return name

    @field_validator("cors_origins")
    @classmethod
    def validate_cors_origins(cls, values: list[str]) -> list[str]:
        for value in values:
            url = urlsplit(value)
            if (
                url.scheme not in {"http", "https"}
                or not url.hostname
                or url.username is not None
                or url.path
                or value != f"{url.scheme}://{url.netloc}"
                or "*" in value
                or any(character.isspace() for character in value)
                or url.port == 0
            ):
                raise ValueError(
                    "Use exact HTTP(S) origins without paths, credentials or wildcards"
                )
        return list(dict.fromkeys(values))
