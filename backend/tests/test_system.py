from uuid import UUID, uuid4

import pytest
from fastapi.exceptions import RequestValidationError
from httpx import ASGITransport, AsyncClient

from app.api import system
from app.core.config import Settings
from app.main import create_app

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
async def client():
    settings = Settings(
        _env_file=None,
        env="test",
        app_name="Fixora Test",
        app_version="1.2.3",
        cors_origins=["http://localhost:3100"],
    )
    transport = ASGITransport(app=create_app(settings), raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://testserver") as test_client:
        yield test_client


@pytest.mark.parametrize("path", ["/health", "/api/v1/health"])
async def test_health(client, path):
    response = await client.get(path)
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"
    data = response.json()
    assert data == {
        "data": {"status": "ok", "service": "Fixora Test"},
        "error": None,
        "request_id": response.headers["X-Request-ID"],
    }
    assert UUID(data["request_id"]).version == 4


async def test_version(client):
    response = await client.get("/api/v1/version")
    assert response.status_code == 200
    assert response.json()["data"] == {
        "service": "Fixora Test",
        "version": "1.2.3",
        "api_version": "v1",
    }


async def test_openapi_lists_endpoints(client):
    response = await client.get("/openapi.json")
    assert response.status_code == 200
    assert set(response.json()["paths"]) == {
        "/health",
        "/api/v1/health",
        "/api/v1/ready",
        "/api/v1/version",
        "/api/v1/users/me",
        "/api/v1/auth/status",
        "/api/v1/admin/access-check",
        "/api/v1/admin/knowledge/documents",
        "/api/v1/admin/knowledge/documents/{version_id}",
        "/api/v1/admin/knowledge/documents/{version_id}/archive",
        "/api/v1/admin/knowledge/documents/{version_id}/publish",
        "/api/v1/admin/knowledge/documents/{version_id}/reindex",
        "/api/v1/admin/knowledge/documents/{version_id}/review",
        "/api/v1/admin/knowledge/figures/{figure_id}",
        "/api/v1/admin/knowledge/jobs/{job_id}",
        "/api/v1/devices/{device_id}/knowledge-coverage",
        "/api/v1/knowledge/documents/{version_id}",
        "/api/v1/knowledge/figures/{figure_id}",
        "/api/v1/knowledge/search",
        "/api/v1/knowledge/supported-devices",
        "/api/v1/devices",
        "/api/v1/devices/{device_id}",
        "/api/v1/devices/{device_id}/passport",
        "/api/v1/devices/{device_id}/passport/records",
        "/api/v1/devices/{device_id}/passport/records/{record_id}",
        "/api/v1/live/sessions",
        "/api/v1/live/sessions/{session_id}",
        "/api/v1/live/sessions/{session_id}/connection-ticket",
        "/api/v1/live/sessions/{session_id}/pause",
        "/api/v1/live/sessions/{session_id}/resume",
        "/api/v1/live/sessions/{session_id}/end",
    }


async def test_missing_route_uses_error_envelope(client):
    response = await client.get("/missing")
    assert response.status_code == 404
    assert response.json() == {
        "data": None,
        "error": {"code": "NOT_FOUND", "message": "Not Found"},
        "request_id": response.headers["X-Request-ID"],
    }


async def test_wrong_method_preserves_allow_header(client):
    response = await client.post("/health")
    assert response.status_code == 405
    assert response.headers["Allow"] == "GET"
    assert response.json()["error"]["code"] == "METHOD_NOT_ALLOWED"


async def test_unexpected_error_is_sanitized(client, monkeypatch):
    def fail(**kwargs):
        raise RuntimeError("Private error details")

    monkeypatch.setattr(system, "VersionInfo", fail)
    response = await client.get("/api/v1/version", headers={"Origin": "http://localhost:3100"})
    assert response.status_code == 500
    assert response.headers["Access-Control-Allow-Origin"] == "http://localhost:3100"
    assert response.json() == {
        "data": None,
        "error": {
            "code": "INTERNAL_ERROR",
            "message": "The application could not process the request",
        },
        "request_id": response.headers["X-Request-ID"],
    }


async def test_validation_failure_omits_rejected_input(client, monkeypatch):
    def fail(**kwargs):
        raise RequestValidationError([{"input": "rejected value"}])

    monkeypatch.setattr(system, "VersionInfo", fail)
    response = await client.get("/api/v1/version")
    assert response.status_code == 422
    assert response.json() == {
        "data": None,
        "error": {"code": "VALIDATION_ERROR", "message": "The request is invalid"},
        "request_id": response.headers["X-Request-ID"],
    }


async def test_accepts_valid_request_id(client):
    request_id = str(uuid4())
    response = await client.get("/health", headers={"X-Request-ID": request_id})
    assert response.headers["X-Request-ID"] == response.json()["request_id"] == request_id


async def test_replaces_invalid_request_id(client):
    response = await client.get("/health", headers={"X-Request-ID": "invalid"})
    assert UUID(response.headers["X-Request-ID"]).version == 4
    assert response.headers["X-Request-ID"] == response.json()["request_id"]


async def test_cors_allows_configured_origin_and_exposes_request_id(client):
    response = await client.get("/health", headers={"Origin": "http://localhost:3100"})
    assert response.headers["Access-Control-Allow-Origin"] == "http://localhost:3100"
    assert response.headers["Access-Control-Expose-Headers"] == "X-Request-ID"
    assert "Access-Control-Allow-Credentials" not in response.headers


async def test_cors_rejects_unconfigured_origin(client):
    response = await client.options(
        "/health",
        headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"},
    )
    assert response.status_code == 400
    assert "Access-Control-Allow-Origin" not in response.headers
    assert UUID(response.headers["X-Request-ID"]).version == 4


async def test_cors_allows_authenticated_profile_patch(client):
    response = await client.options(
        "/api/v1/users/me",
        headers={
            "Origin": "http://localhost:3100",
            "Access-Control-Request-Method": "PATCH",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == "http://localhost:3100"
