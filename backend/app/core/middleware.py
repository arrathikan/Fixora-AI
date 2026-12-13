from time import perf_counter
from uuid import UUID, uuid4

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.logging import logger

REQUEST_ID_HEADER = "X-Request-ID"


def request_id_from(scope: Scope) -> UUID:
    value = Headers(scope=scope).get(REQUEST_ID_HEADER, "")
    if len(value) == 36:
        try:
            candidate = UUID(value)
            if str(candidate) == value.lower():
                return candidate
        except ValueError:
            pass
    return uuid4()


class RequestContextMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request_id = request_id_from(scope)
        scope.setdefault("state", {})["request_id"] = request_id
        started = perf_counter()
        status = 500

        async def send_response(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                MutableHeaders(scope=message)[REQUEST_ID_HEADER] = str(request_id)
            await send(message)

        try:
            await self.app(scope, receive, send_response)
        finally:
            logger.info(
                "http_request",
                extra={
                    "event_data": {
                        "request_id": str(request_id),
                        "method": scope["method"],
                        "route": getattr(scope.get("route"), "path", None),
                        "status": status,
                        "duration_ms": round((perf_counter() - started) * 1000, 2),
                    }
                },
            )
