import json
from asyncio import Lock, timeout
from dataclasses import dataclass
from time import monotonic
from typing import Literal

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPublicKey

from app.core.config import Settings

Role = Literal["user", "technician", "supplier", "admin"]
APPLICATION_ROLES = frozenset({"user", "technician", "supplier", "admin"})
AUTHORIZED_CLIENTS = frozenset({"fixora-web", "fixora-mobile"})
AUDIENCE = "fixora-api"
REQUIRED_CLAIMS = ("iss", "sub", "aud", "exp", "iat", "typ", "azp")


class AuthenticationFailure(Exception):
    def __init__(self, reason: str) -> None:
        self.reason = reason
        super().__init__(reason)


class InvalidAccessToken(AuthenticationFailure):
    """Token failed cryptographic or claim validation."""


class ForbiddenIdentity(AuthenticationFailure):
    """Verified identity lacks permission to access Fixora."""


class IdentityServiceUnavailable(AuthenticationFailure):
    """Trusted signing keys could not be retrieved."""


@dataclass(frozen=True)
class Identity:
    issuer: str
    subject: str
    email: str
    display_name: str
    issued_at: int
    roles: tuple[Role, ...]
    expires_at: int
    client_id: str


class SigningKeys:
    def __init__(self, settings: Settings, client: httpx.AsyncClient) -> None:
        self.settings = settings
        self.client = client
        self._keys: dict[str, RSAPublicKey] = {}
        self._expires_at = 0.0
        self._refresh_after = 0.0
        self._last_refresh_failed = False
        self._lock = Lock()

    async def lookup(self, kid: str) -> RSAPublicKey:
        if monotonic() < self._expires_at and kid in self._keys:
            return self._keys[kid]

        async with self._lock:
            now = monotonic()
            if now < self._expires_at and kid in self._keys:
                return self._keys[kid]
            if now >= self._refresh_after:
                await self._refresh()
            elif self._last_refresh_failed or now >= self._expires_at:
                raise IdentityServiceUnavailable("jwks_refresh_unavailable")

            if kid not in self._keys:
                raise InvalidAccessToken("unknown_signing_key")
            return self._keys[kid]

    async def _refresh(self) -> None:
        try:
            # Bound the entire HTTP request, including streamed content.
            async with (
                timeout(3),
                self.client.stream("GET", self.settings.jwks_endpoint) as response,
            ):
                response.raise_for_status()
                body = bytearray()
                async for chunk in response.aiter_bytes():
                    body.extend(chunk)
                    if len(body) > 128 * 1024:
                        raise ValueError("Signing key response exceeded the limit")
            keys = self._parse_keys(body)
        except (
            httpx.HTTPError,
            ValueError,
            TypeError,
            RecursionError,
            jwt.PyJWTError,
            TimeoutError,
        ) as exc:
            self._last_refresh_failed = True
            raise IdentityServiceUnavailable(type(exc).__name__) from exc
        else:
            self._keys = keys
            self._expires_at = monotonic() + self.settings.oidc_jwks_ttl_seconds
            self._last_refresh_failed = False
        finally:
            self._refresh_after = monotonic() + self.settings.oidc_jwks_refresh_interval_seconds

    @staticmethod
    def _parse_keys(body: bytearray) -> dict[str, RSAPublicKey]:
        document = json.loads(body)
        if not isinstance(document, dict):
            raise ValueError("Invalid JWKS")
        entries = document.get("keys")
        if not isinstance(entries, list) or not 0 < len(entries) <= 64:
            raise ValueError("Invalid JWKS")
        keys = {}
        for entry in entries:
            if not isinstance(entry, dict):
                raise ValueError("Invalid JWK")
            if (
                entry.get("kty") != "RSA"
                or entry.get("use", "sig") != "sig"
                or entry.get("alg", "RS256") != "RS256"
                or ("key_ops" in entry and entry["key_ops"] != ["verify"])
            ):
                continue
            kid = entry.get("kid")
            if not isinstance(kid, str) or not 0 < len(kid) <= 256 or kid in keys:
                raise ValueError("Invalid signing key identifier")
            key = jwt.PyJWK.from_dict(entry, algorithm="RS256").key
            if not isinstance(key, RSAPublicKey) or key.key_size < 2048:
                raise ValueError("Unsupported signing key")
            keys[kid] = key
        if not keys:
            raise ValueError("No usable signing keys")
        return keys


class TokenVerifier:
    def __init__(self, settings: Settings, client: httpx.AsyncClient) -> None:
        self.settings = settings
        self.keys = SigningKeys(settings, client)

    async def verify(self, token: str) -> Identity:
        if not 0 < len(token) <= 16384:
            raise InvalidAccessToken("invalid_token_length")

        try:
            header = jwt.get_unverified_header(token)
            kid = header.get("kid")
            if (
                header.get("alg") != "RS256"
                or "crit" in header
                or not isinstance(kid, str)
                or not 0 < len(kid) <= 256
            ):
                raise InvalidAccessToken("unsupported_token_header")
            key = await self.keys.lookup(kid)
            claims = jwt.decode(
                token,
                key,
                algorithms=["RS256"],
                audience=AUDIENCE,
                issuer=self.settings.oidc_issuer,
                options={"require": REQUIRED_CLAIMS},
            )
        except jwt.MissingRequiredClaimError as exc:
            reason = (
                f"missing_claim_{exc.claim}" if exc.claim in REQUIRED_CLAIMS else "missing_claim"
            )
            raise InvalidAccessToken(reason) from exc
        except (jwt.PyJWTError, ValueError, TypeError, OverflowError, RecursionError) as exc:
            raise InvalidAccessToken(type(exc).__name__) from exc

        subject = claims["sub"]
        if claims["typ"] != "Bearer":
            raise InvalidAccessToken("unsupported_token_type")
        if not isinstance(claims["azp"], str) or claims["azp"] not in AUTHORIZED_CLIENTS:
            raise InvalidAccessToken("unauthorized_client")
        if (
            not isinstance(subject, str)
            or not 0 < len(subject) <= 255
            or any(ord(character) < 32 or ord(character) == 127 for character in subject)
        ):
            raise InvalidAccessToken("invalid_subject")
        if (
            type(claims["exp"]) is not int
            or type(claims["iat"]) is not int
            or ("nbf" in claims and type(claims["nbf"]) is not int)
            or claims["iat"] >= claims["exp"]
        ):
            raise InvalidAccessToken("invalid_token_timestamps")

        email = claims.get("email")
        if (
            claims.get("email_verified") is not True
            or not isinstance(email, str)
            or not 0 < len(email) <= 320
            or "@" not in email
            or any(character.isspace() or ord(character) < 32 for character in email)
        ):
            raise ForbiddenIdentity("invalid_or_unverified_email")

        realm_access = claims.get("realm_access")
        token_roles = realm_access.get("roles") if isinstance(realm_access, dict) else None
        if not isinstance(token_roles, list) or any(
            not isinstance(role, str) for role in token_roles
        ):
            raise ForbiddenIdentity("invalid_role_claim")
        roles = tuple(sorted(APPLICATION_ROLES.intersection(token_roles)))
        if not roles:
            raise ForbiddenIdentity("missing_application_role")

        display_name = claims.get("name")
        if not isinstance(display_name, str) or not display_name.strip():
            display_name = claims.get("preferred_username")
        if not isinstance(display_name, str):
            display_name = "Fixora user"
        display_name = "".join(
            character
            for character in display_name
            if ord(character) >= 32 and ord(character) != 127
        ).strip()[:120]

        return Identity(
            issuer=self.settings.oidc_issuer,
            subject=subject,
            email=email,
            display_name=display_name or "Fixora user",
            issued_at=claims["iat"],
            roles=roles,
            expires_at=claims["exp"],
            client_id=claims["azp"],
        )
