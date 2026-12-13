import pytest
from pydantic import ValidationError

from app.core.config import Settings


def test_environment_overrides_dotenv(tmp_path, monkeypatch):
    dotenv = tmp_path / ".env"
    dotenv.write_text(
        'FIXORA_APP_NAME="Fixora Local"\n'
        "FIXORA_ENV=development\n"
        "FIXORA_PORT=8010\n"
        'FIXORA_CORS_ORIGINS=["http://localhost:3100"]\n',
        encoding="utf-8",
    )
    monkeypatch.setenv("FIXORA_PORT", "8020")
    settings = Settings(_env_file=dotenv)
    assert settings.app_name == "Fixora Local"
    assert settings.env == "development"
    assert settings.port == 8020
    assert settings.cors_origins == ["http://localhost:3100"]


@pytest.mark.parametrize(
    "overrides",
    [
        {"app_name": " "},
        {"app_version": "latest"},
        {"env": "invalid"},
        {"host": "https://localhost"},
        {"port": 0},
        {"port": 65536},
        {"cors_origins": ["*"]},
        {"cors_origins": ["https://*.example.test"]},
        {"cors_origins": ["https://example.test/path"]},
        {"cors_origins": ["https://owner@example.test"]},
        {"cors_origins": ["https://example.test:65536"]},
    ],
)
def test_invalid_settings_fail(overrides):
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **overrides)


def test_an_empty_cors_allowlist_is_supported():
    assert Settings(_env_file=None, cors_origins=[]).cors_origins == []
