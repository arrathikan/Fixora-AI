from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, field_validator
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
