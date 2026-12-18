from collections.abc import Callable
from time import monotonic
from typing import Annotated

from fastapi import Depends, HTTPException, Request, Security
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.auth.tokens import (
    ForbiddenIdentity,
    Identity,
    IdentityServiceUnavailable,
    InvalidAccessToken,
    Role,
)
from app.core.logging import logger

bearer = HTTPBearer(auto_error=False)


class RateLimiter:
    """Bounded per-process, fixed-window rate limiter for authenticated API traffic."""

    def __init__(self, limit: int) -> None:
        self.limit = limit
        self.window = int(monotonic() // 60)
        self.counts: dict[str, int] = {}

    def check(self, key: str) -> None:
        window = int(monotonic() // 60)
        if window != self.window:
            self.window = window
            self.counts.clear()

        count = self.counts.get(key, 0)
        if count >= self.limit or (count == 0 and len(self.counts) >= 8192):
            raise HTTPException(
                status_code=429, headers={"Retry-After": str(max(1, 60 - int(monotonic() % 60)))}
            )
        self.counts[key] = count + 1


def reject(
    request: Request, reason: str, status_code: int, *, detail: str | None = None
) -> HTTPException:
    event_data = {"request_id": str(request.state.request_id), "reason": reason}
    if detail is not None:
        event_data["detail"] = detail
    logger.warning(
        "auth_rejected",
        extra={"event_data": event_data},
    )
    headers = {"WWW-Authenticate": "Bearer"} if status_code == 401 else None
    return HTTPException(status_code=status_code, headers=headers)


async def authenticated_user(
    request: Request, credentials: Annotated[HTTPAuthorizationCredentials | None, Security(bearer)]
) -> Identity:
    client_host = request.client.host if request.client else "unknown"
    ip_limiter = getattr(request.app.state, "auth_ip_limiter", None)
    if ip_limiter is not None:
        ip_limiter.check(client_host)
    if not credentials:
        raise reject(request, "missing_access_token", 401)

    verifier = getattr(request.app.state, "token_verifier", None)
    if verifier is None:
        raise reject(request, "identity_service_unavailable", 503)

    try:
        identity = await verifier.verify(credentials.credentials)
    except InvalidAccessToken as exc:
        raise reject(request, "invalid_access_token", 401, detail=exc.reason) from None
    except ForbiddenIdentity as exc:
        raise reject(request, "forbidden_identity", 403, detail=exc.reason) from None
    except IdentityServiceUnavailable as exc:
        raise reject(request, "identity_service_unavailable", 503, detail=exc.reason) from None

    request.app.state.auth_user_limiter.check(identity.subject)
    return identity


AuthenticatedUser = Annotated[Identity, Depends(authenticated_user)]


def require_roles(*roles: Role) -> Callable:
    async def authorize(request: Request, identity: AuthenticatedUser) -> Identity:
        if not set(roles).intersection(identity.roles):
            raise reject(request, "missing_required_role", 403)
        return identity

    return authorize
