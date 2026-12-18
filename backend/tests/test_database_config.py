import pytest
from pydantic import ValidationError

from app.db.config import DatabaseSettings, MigrationSettings


def test_runtime_and_migration_settings_use_separate_env_files(tmp_path):
    runtime_file = tmp_path / "runtime.env"
    migration_file = tmp_path / "migrations.env"
    runtime_file.write_text(
        "FIXORA_DB_HOST=postgres\nFIXORA_DB_USER=runtime\nFIXORA_DB_PASSWORD=example@:/%\n"
    )
    migration_file.write_text(
        "FIXORA_MIGRATION_DB_USER=migrator\n"
        "FIXORA_MIGRATION_DB_PASSWORD=sample-migration-value\n"
        "FIXORA_MIGRATION_DB_RUNTIME_ROLE=runtime\n"
    )

    runtime = DatabaseSettings(_env_file=runtime_file)
    migration = MigrationSettings(_env_file=migration_file)
    assert runtime.url().host == "postgres"
    assert runtime.url().username == "runtime"
    assert runtime.url().password == "example@:/%"
    assert "example@:/%" not in str(runtime.url())
    assert "example@:/%" not in repr(runtime)
    assert migration.url().username == "migrator"
    assert migration.runtime_role == runtime.user
    assert migration.url().password != runtime.url().password


@pytest.mark.parametrize(
    "overrides",
    [
        {"port": 0},
        {"host": "http://postgres"},
        {"user": "not a role"},
        {"database": ""},
        {"pool_size": 0},
        {"max_overflow": -1},
        {"pool_timeout": 0},
        {"connect_timeout": 1},
        {"readiness_timeout": 11},
        {"sslmode": "unknown"},
        {"password": "sample\0secret"},
    ],
)
def test_invalid_database_settings(overrides):
    with pytest.raises(ValidationError) as exc:
        DatabaseSettings(_env_file=None, **overrides)
    assert "sample" not in str(exc.value)


def test_migration_requires_its_own_role_and_password():
    with pytest.raises(ValidationError, match="Migration and runtime roles must be different"):
        MigrationSettings(_env_file=None, user="same_role", runtime_role="same_role")

    with pytest.raises(ValueError, match="Database password is required"):
        MigrationSettings(_env_file=None, password=None).url()
