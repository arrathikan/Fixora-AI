import asyncio
import os
import re
from contextlib import aclosing, asynccontextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest
from alembic.config import Config
from asgi_lifespan import LifespanManager
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from starlette.requests import Request

from alembic import command
from app.core.config import Settings
from app.db.config import DatabaseSettings, MigrationSettings
from app.db.session import Database, get_session
from app.main import create_app


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture(scope="module")
def credentials():
    expected_name = os.environ.get("FIXORA_DISPOSABLE_DATABASE", "")
    if not re.fullmatch(r"fixora_test_[0-9a-f]{12}", expected_name):
        pytest.fail("Run scripts/test-database.sh to provision a disposable PostgreSQL database")

    runtime = DatabaseSettings(_env_file=None)
    migration = MigrationSettings(_env_file=None)
    if (
        runtime.database != expected_name
        or migration.database != expected_name
        or runtime.host != "127.0.0.1"
        or runtime.host != migration.host
        or runtime.port != migration.port
        or runtime.user != migration.runtime_role
        or not runtime.password
        or not migration.password
    ):
        pytest.fail("Integration database settings must match the disposable local database")
    return runtime, migration


@pytest.fixture(scope="module")
def migrated(credentials):
    config = Config(Path(__file__).resolve().parents[1] / "alembic.ini")
    command.upgrade(config, "head")
    return config


@pytest.fixture
async def database(credentials, migrated):
    runtime, _migration = credentials
    db = Database(runtime)
    try:
        yield db
    finally:
        await db.close()


@asynccontextmanager
async def api_client(settings):
    app = create_app(Settings(_env_file=None, env="test"), database_settings=settings)
    async with (
        LifespanManager(app) as lifetime,
        AsyncClient(transport=ASGITransport(app=lifetime.app), base_url="http://test") as client,
    ):
        yield client


def migration_database(migration):
    return Database(
        DatabaseSettings(_env_file=None, **migration.model_dump(exclude={"runtime_role"}))
    )


def test_migration_upgrade_downgrade_and_reupgrade(credentials, migrated):
    _runtime, migration = credentials

    async def check_state(revision, runtime_schema_usage):
        database = migration_database(migration)
        try:
            async with database.sessions() as session:
                assert await session.scalar(text("SELECT current_user")) == migration.user
                state = await session.scalar(
                    text("SELECT version_num FROM fixora_migrations.alembic_version")
                )
                assert state == revision
                access = await session.scalar(
                    text("SELECT has_schema_privilege(:role, 'fixora', 'USAGE')"),
                    {"role": migration.runtime_role},
                )
                assert access is runtime_schema_usage
        finally:
            await database.close()

    asyncio.run(check_state("0001", True))
    command.downgrade(migrated, "base")
    try:
        asyncio.run(check_state(None, False))
    finally:
        command.upgrade(migrated, "head")
    asyncio.run(check_state("0001", True))


@pytest.mark.anyio
async def test_postgresql_extensions_and_runtime_connection(database, credentials):
    runtime, _migration = credentials
    async with database.sessions() as session:
        assert await session.scalar(text("SELECT current_user")) == runtime.user
        version = await session.scalar(text("SHOW server_version_num"))
        assert 170000 <= int(version) < 180000
        results = await session.execute(
            text(
                "SELECT extname, extversion FROM pg_extension "
                "WHERE extname IN ('vector', 'postgis')"
            )
        )
        versions = dict(results.tuples().all())
        assert versions == {"vector": "0.8.7", "postgis": "3.7.0"}
        length = await session.scalar(text("SELECT '[1,2]'::vector <-> '[4,6]'::vector"))
        assert length == 5
        point = await session.scalar(text("SELECT ST_AsText(ST_MakePoint(80, 7))"))
        assert point == "POINT(80 7)"


@pytest.mark.anyio
async def test_request_session_closes_and_transactions_commit_and_rollback(database, credentials):
    _runtime, migration = credentials
    owner = migration_database(migration)
    request = Request(
        {"type": "http", "app": SimpleNamespace(state=SimpleNamespace(database=database))}
    )
    try:
        async with owner.engine.begin() as conn:
            await conn.execute(
                text(
                    "CREATE TABLE fixora.transaction_probe "
                    "(id integer GENERATED ALWAYS AS IDENTITY, value text)"
                )
            )

        async with aclosing(get_session(request)) as sessions:
            session = await anext(sessions)
            async with session.begin():
                await session.execute(
                    text("INSERT INTO fixora.transaction_probe (value) VALUES ('committed')")
                )

            with pytest.raises(RuntimeError, match="force rollback"):
                async with session.begin():
                    await session.execute(
                        text("INSERT INTO fixora.transaction_probe (value) VALUES ('rolled back')")
                    )
                    raise RuntimeError("force rollback")

            await session.execute(
                text("INSERT INTO fixora.transaction_probe (value) VALUES ('uncommitted')")
            )
            assert session.in_transaction()
        assert not session.in_transaction()
        assert database.engine.pool.checkedout() == 0

        async with database.sessions() as verification:
            assert await verification.scalar(
                text("SELECT has_sequence_privilege('fixora.transaction_probe_id_seq', 'USAGE')")
            )
            saved = await verification.scalars(text("SELECT value FROM fixora.transaction_probe"))
            assert saved.all() == ["committed"]
            await verification.execute(
                text("UPDATE fixora.transaction_probe SET value = 'updated'")
            )
            await verification.execute(text("DELETE FROM fixora.transaction_probe"))
            await verification.commit()
    finally:
        try:
            async with owner.engine.begin() as conn:
                await conn.execute(text("DROP TABLE IF EXISTS fixora.transaction_probe"))
        finally:
            await owner.close()


@pytest.mark.anyio
async def test_runtime_lacks_administration_privileges(database):
    async with database.sessions() as session:
        limits = await session.execute(
            text(
                "SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, "
                "has_database_privilege(current_database(), 'CREATE'), "
                "has_database_privilege(current_database(), 'TEMP'), "
                "has_database_privilege('postgres', 'CONNECT'), "
                "has_database_privilege('template1', 'CONNECT'), "
                "has_schema_privilege('fixora', 'CREATE'), "
                "has_schema_privilege('extensions', 'CREATE'), "
                "has_schema_privilege('fixora_migrations', 'USAGE') "
                "FROM pg_roles WHERE rolname = current_user"
            )
        )
        assert limits.one() == (False,) * 12

        for sql in (
            "CREATE TABLE fixora.forbidden (id integer)",
            "SELECT version_num FROM fixora_migrations.alembic_version",
        ):
            with pytest.raises(DBAPIError) as exc:
                await session.execute(text(sql))
            assert exc.value.orig.sqlstate == "42501"
            await session.rollback()


@pytest.mark.anyio
async def test_readiness_and_liveness_with_real_postgresql(credentials, migrated):
    runtime, _migration = credentials
    async with api_client(runtime) as client:
        ready = await client.get("/api/v1/ready")
        assert ready.status_code == 200
        assert ready.json()["data"] == {"status": "ready"}
        assert ready.headers["cache-control"] == "no-store"
        assert ready.json()["request_id"] == ready.headers["x-request-id"]

    wrong_credentials = runtime.model_copy(
        update={"password": SecretStr("invalid-local-test-password")}
    )
    async with api_client(wrong_credentials) as client:
        assert (await client.get("/api/v1/health")).status_code == 200
        unavailable = await client.get("/api/v1/ready")
        assert unavailable.status_code == 503
        assert unavailable.json()["error"] == {
            "code": "DATABASE_UNAVAILABLE",
            "message": "Database unavailable",
        }
