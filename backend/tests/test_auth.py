from base64 import urlsafe_b64encode
from time import time

import httpx
import pytest
from asgi_lifespan import LifespanManager
from fastapi import HTTPException
from pydantic import ValidationError

from app.auth import tokens
from app.auth.dependencies import RateLimiter
from app.auth.tokens import ForbiddenIdentity, IdentityServiceUnavailable, InvalidAccessToken
from app.core.config import Settings
from app.db.config import DatabaseSettings
from app.main import create_app
from app.schemas.users import ProfilePatch
from tests.oidc_helpers import ISSUER, KeycloakKeys, SigningIdentity

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture(scope="module")
def signing_key():
    return SigningIdentity.create("key-1")


@pytest.fixture(scope="module")
def rotated_key():
    return SigningIdentity.create("key-2")


@pytest.fixture
def provider(signing_key):
    return KeycloakKeys([signing_key])


@pytest.fixture
async def verifier(provider):
    settings = Settings(_env_file=None, env="test", oidc_issuer=ISSUER)
    async with httpx.AsyncClient(transport=provider.transport()) as client:
        yield tokens.TokenVerifier(settings, client)


@pytest.fixture
async def client(provider):
    app = create_app(
        Settings(_env_file=None, env="test", oidc_issuer=ISSUER),
        DatabaseSettings(_env_file=None, password=None),
        jwks_transport=provider.transport(),
    )
    async with (
        LifespanManager(app) as lifetime,
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=lifetime.app), base_url="http://test"
        ) as client,
    ):
        yield client


async def test_verified_access_token_with_cached_keys(verifier, provider, signing_key):
    token = signing_key.token(realm_access={"roles": ["admin", "user", "other-role"]})
    identity = await verifier.verify(token)
    assert identity.issuer == ISSUER
    assert identity.subject == "test-subject"
    assert identity.roles == ("admin", "user")
    assert await verifier.verify(token) == identity
    assert provider.calls == 1


@pytest.mark.parametrize(
    "claim_changes",
    [
        {"exp": 1},
        {"iat": True},
        {"iss": "http://wrong.example.test/realms/fixora"},
        {"aud": ["fixora-web", "account"]},
        {"typ": "ID"},
        {"typ": "Refresh"},
        {"azp": "admin-cli"},
        {"sub": ""},
    ],
)
async def test_invalid_access_token_claims(verifier, signing_key, claim_changes):
    with pytest.raises(InvalidAccessToken):
        await verifier.verify(signing_key.token(**claim_changes))


async def test_invalid_signature_and_unsupported_algorithm(verifier, signing_key, rotated_key):
    from jwt import encode

    with pytest.raises(InvalidAccessToken):
        await verifier.verify(rotated_key.token())
    forged = encode(
        {"sub": "test-subject"},
        "test-only-hmac-key-with-enough-length",
        algorithm="HS256",
        headers={"kid": signing_key.kid},
    )
    with pytest.raises(InvalidAccessToken):
        await verifier.verify(forged)

    token = signing_key.token()
    header, payload, signature = token.split(".")
    replacement = "A" if signature[0] != "A" else "B"
    with pytest.raises(InvalidAccessToken):
        await verifier.verify(f"{header}.{payload}.{replacement}{signature[1:]}")


async def test_malformed_deep_jwt_header_returns_401(client, provider):
    header = b'{"value":' + b"[" * 3000 + b"0" + b"]" * 3000 + b"}"
    token = urlsafe_b64encode(header).decode().rstrip("=") + ".e30.YQ"
    response = await client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401
    assert provider.calls == 0


async def test_malformed_deep_jwks_returns_503(signing_key):
    document = b'{"keys":' + b"[" * 3000 + b"0" + b"]" * 3000 + b"}"
    transport = httpx.MockTransport(lambda request: httpx.Response(200, content=document))
    app = create_app(
        Settings(_env_file=None, env="test", oidc_issuer=ISSUER),
        DatabaseSettings(_env_file=None, password=None),
        jwks_transport=transport,
    )
    async with (
        LifespanManager(app) as lifetime,
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=lifetime.app), base_url="http://test"
        ) as client,
    ):
        response = await client.get(
            "/api/v1/users/me", headers={"Authorization": f"Bearer {signing_key.token()}"}
        )
    assert response.status_code == 503


@pytest.mark.parametrize(
    "claim_changes",
    [
        {"email": ""},
        {"realm_access": {"roles": ["realm-management"]}},
        {"realm_access": {"roles": "admin"}},
    ],
)
async def test_identity_must_have_valid_email_and_application_role(
    verifier, signing_key, claim_changes
):
    with pytest.raises(ForbiddenIdentity):
        await verifier.verify(signing_key.token(**claim_changes))


async def test_identity_allows_unverified_email(verifier, signing_key):
    identity = await verifier.verify(signing_key.token(email_verified=False))
    assert identity.email == "fixture@example.test"


async def test_rotation_and_unavailability(
    monkeypatch, verifier, provider, signing_key, rotated_key
):
    clock = [100.0]
    monkeypatch.setattr(tokens, "monotonic", lambda: clock[0])
    await verifier.verify(signing_key.token())

    provider.keys = [rotated_key]
    clock[0] += 6
    assert (await verifier.verify(rotated_key.token())).subject == "test-subject"
    assert provider.calls == 2
    with pytest.raises(InvalidAccessToken):
        await verifier.verify(signing_key.token())
    assert provider.calls == 2

    # Valid cached keys remain usable; an expired cache must fail closed on an outage.
    provider.fail = True
    clock[0] += 1
    assert (await verifier.verify(rotated_key.token())).subject == "test-subject"
    clock[0] += 301
    with pytest.raises(IdentityServiceUnavailable):
        await verifier.verify(rotated_key.token())
    with pytest.raises(IdentityServiceUnavailable):
        await verifier.verify(rotated_key.token())
    assert provider.calls == 3


@pytest.mark.parametrize("path", ["/users/me", "/auth/status", "/admin/access-check"])
async def test_protected_routes_require_bearer_access_token(client, provider, path):
    response = await client.get("/api/v1" + path)
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    assert response.headers["cache-control"] == "no-store"
    assert provider.calls == 0


async def test_admin_denied_before_database_access(client, signing_key):
    response = await client.get(
        "/api/v1/admin/access-check",
        headers={"Authorization": f"Bearer {signing_key.token()}"},
    )
    assert response.status_code == 403


async def test_verified_admin_requires_available_profile_database(client, signing_key):
    response = await client.get(
        "/api/v1/admin/access-check",
        headers={"Authorization": "Bearer " + signing_key.token(realm_access={"roles": ["admin"]})},
    )
    assert response.status_code == 503


async def test_jwks_failure_maps_to_sanitized_503(client, provider, signing_key):
    provider.fail = True
    response = await client.get(
        "/api/v1/users/me", headers={"Authorization": f"Bearer {signing_key.token()}"}
    )
    assert response.status_code == 503
    assert response.json()["error"] == {
        "code": "SERVICE_UNAVAILABLE",
        "message": "The application could not process the request",
    }
    assert (await client.get("/health")).status_code == 200


async def test_invalid_token_returns_401(client, signing_key):
    response = await client.get(
        "/api/v1/users/me",
        headers={"Authorization": "Bearer " + signing_key.token(exp=int(time()) - 10)},
    )
    assert response.status_code == 401


async def test_auth_rejection_logs_only_sanitized_diagnostic(client, signing_key, monkeypatch):
    events = []
    monkeypatch.setattr(
        "app.auth.dependencies.logger.warning",
        lambda event, *, extra: events.append((event, extra)),
    )
    token = signing_key.token(iss="https://private.example.test/realms/private-issuer")
    response = await client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401
    assert events == [
        (
            "auth_rejected",
            {
                "event_data": {
                    "request_id": response.headers["x-request-id"],
                    "reason": "invalid_access_token",
                    "detail": "InvalidIssuerError",
                }
            },
        )
    ]
    assert "InvalidIssuerError" not in response.text


async def test_profile_patch_rejects_protected_and_malformed_fields():
    for body in [
        {"email": "changed@example.test"},
        {"identity_subject": "other"},
        {"roles": ["admin"]},
        {"account_status": "active"},
        {"preferred_language": "fr"},
        {"display_name": "  "},
        {"display_name": None},
        {"display_name": "bad\x00name"},
        {},
    ]:
        with pytest.raises(ValidationError):
            ProfilePatch.model_validate(body)
    patch = ProfilePatch.model_validate({"display_name": "  T. User ", "preferred_language": "ta"})
    assert patch.model_dump(exclude_unset=True) == {
        "display_name": "T. User",
        "preferred_language": "ta",
    }


async def test_rate_limiting():
    limiter = RateLimiter(2)
    limiter.check("identity")
    limiter.check("identity")
    with pytest.raises(HTTPException) as exc:
        limiter.check("identity")
    assert exc.value.status_code == 429
    limiter.check("other")


async def test_production_settings_require_https():
    with pytest.raises(ValidationError):
        Settings(_env_file=None, env="production", oidc_issuer=ISSUER)
    settings = Settings(
        _env_file=None,
        env="production",
        oidc_issuer="https://login.example.test/realms/fixora",
        cors_origins=["https://app.example.test"],
    )
    assert (
        settings.jwks_endpoint
        == "https://login.example.test/realms/fixora/protocol/openid-connect/certs"
    )
    with pytest.raises(ValidationError, match="Production CORS origins require HTTPS"):
        Settings(
            _env_file=None,
            env="production",
            oidc_issuer="https://login.example.test/realms/fixora",
            cors_origins=["http://app.example.test"],
        )
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None, env="test", oidc_issuer="http://example.test/realms/fixora?jwt=bad"
        )


async def test_unauthenticated_requests_are_rate_limited():
    app = create_app(
        Settings(_env_file=None, env="test", auth_ip_rate_limit_per_minute=2),
        DatabaseSettings(_env_file=None, password=None),
    )
    async with (
        LifespanManager(app) as lifetime,
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=lifetime.app), base_url="http://test"
        ) as client,
    ):
        for _ in range(2):
            assert (await client.get("/api/v1/users/me")).status_code == 401
        response = await client.get("/api/v1/auth/status")
        assert response.status_code == 429
        assert 1 <= int(response.headers["retry-after"]) <= 60
