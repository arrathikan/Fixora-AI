import logging
from copy import deepcopy

import uvicorn
from starlette.types import ASGIApp
from uvicorn.config import LOGGING_CONFIG

from app.core.config import Settings
from app.live.protocol import MAX_MESSAGE_BYTES
from app.main import create_app


class SafeTransportLogs(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        # The WebSocket library can log handshake URLs and entire data frames at
        # debug level. Gateway lifecycle metrics already provide sanitized diagnostics.
        return "/websockets/" not in record.pathname.replace("\\", "/")


def serve(settings: Settings, app: ASGIApp) -> None:
    log_config = deepcopy(LOGGING_CONFIG)
    log_config["filters"] = {"safe_transport": {"()": SafeTransportLogs}}
    log_config["handlers"]["default"]["filters"] = ["safe_transport"]
    uvicorn.run(
        app,
        host=settings.host,
        port=settings.port,
        log_level=settings.log_level.lower(),
        log_config=log_config,
        access_log=False,
        ws="websockets-sansio",
        ws_max_size=MAX_MESSAGE_BYTES,
        ws_per_message_deflate=False,
    )


def main() -> None:
    settings = Settings()
    serve(settings, create_app(settings))


if __name__ == "__main__":
    main()
