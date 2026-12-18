import json
from dataclasses import dataclass
from time import time

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from jwt.algorithms import RSAAlgorithm

ISSUER = "http://localhost:8082/realms/fixora"


@dataclass
class SigningIdentity:
    kid: str
    key: rsa.RSAPrivateKey

    @classmethod
    def create(cls, kid: str) -> "SigningIdentity":
        return cls(kid, rsa.generate_private_key(public_exponent=65537, key_size=2048))

    def jwk(self) -> dict:
        return {
            **json.loads(RSAAlgorithm.to_jwk(self.key.public_key())),
            "kid": self.kid,
            "alg": "RS256",
            "use": "sig",
        }

    def token(self, **claims) -> str:
        now = int(time())
        return jwt.encode(
            {
                "iss": ISSUER,
                "sub": "test-subject",
                "aud": ["account", "fixora-api"],
                "azp": "fixora-web",
                "typ": "Bearer",
                "iat": now,
                "exp": now + 300,
                "email": "fixture@example.test",
                "email_verified": True,
                "name": "Test User",
                "realm_access": {"roles": ["default-roles-fixora", "user"]},
                **claims,
            },
            self.key,
            algorithm="RS256",
            headers={"kid": self.kid},
        )


class KeycloakKeys:
    def __init__(self, keys: list[SigningIdentity]) -> None:
        self.keys = keys
        self.fail = False
        self.calls = 0

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handle)

    async def handle(self, request: httpx.Request) -> httpx.Response:
        self.calls += 1
        assert str(request.url) == f"{ISSUER}/protocol/openid-connect/certs"
        if self.fail:
            raise httpx.ConnectError("unavailable", request=request)
        return httpx.Response(200, json={"keys": [key.jwk() for key in self.keys]})
