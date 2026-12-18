from asyncio import sleep
from types import SimpleNamespace

import pytest
from asgi_lifespan import LifespanManager
from httpx import ASGITransport, AsyncClient

from app.api import system
from app.db.config import DatabaseSettings
from app.main import create_app

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
async def client():
    app = create_app(database_settings=DatabaseSettings(_env_file=None, password=None))
    async with (
        LifespanManager(app) as lifespan,
        AsyncClient(transport=ASGITransport(app=lifespan.app), base_url="http://test") as client,
    ):
        yield client


async def test_liveness_does_not_require_a_configured_database(client):
    for path in ("/health", "/api/v1/health"):
        response = await client.get(path)
        assert response.status_code == 200
        assert response.json()["data"]["status"] == "ok"

    response = await client.get("/api/v1/ready")
    assert response.status_code == 503
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {
        "data": None,
        "error": {"code": "DATABASE_UNAVAILABLE", "message": "Database unavailable"},
        "request_id": response.headers["x-request-id"],
    }


async def test_readiness_deadline_cancels_check_and_closes_session(client, monkeypatch):
    events = []

    class SlowSession:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            events.append("closed")

        async def execute(self, statement):
            assert str(statement) == "SELECT 1"
            events.append("queried")
            await sleep(5)
            pytest.fail("Readiness did not interrupt a slow query")

    database = SimpleNamespace(readiness_timeout=0.01, sessions=SlowSession)
    monkeypatch.setattr(system, "get_database", lambda _request: database)
    response = await client.get("/api/v1/ready")
    assert response.status_code == 503
    assert events == ["queried", "closed"]
