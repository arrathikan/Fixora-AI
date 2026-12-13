# Backend

FastAPI exposes the Step 2 application health and version interface. It validates configuration at startup and includes a request ID in response envelopes and the `X-Request-ID` header. Application request logs are JSON and omit query strings and request bodies.

| Endpoint | Result |
| --- | --- |
| `GET /health` | An HTTP 200 response when the running application can handle the request |
| `GET /api/v1/health` | The same check under the versioned API |
| `GET /api/v1/version` | The configured application name and version, and API version `v1` |
| `GET /docs`, `GET /openapi.json` | Interactive documentation and the OpenAPI description |

Successful API responses contain `data`, `error: null` and `request_id`. Handled API failures use the same envelope with `data: null` and an error code and message. Health reports only the application, which currently has no external service dependencies.

`app/api` contains route adapters, `app/core` holds validated configuration, error handling and request middleware, and `app/schemas` declares response types. `app/models`, `app/repositories` and `app/services` are reserved for later stages.

Run from this directory with `uv sync --locked --python 3.12` and `uv run --locked python -m app`. When using Uvicorn directly, point it at `app.main:create_app --factory` and set `--host` and `--port` explicitly. The module launcher uses `FIXORA_HOST` and `FIXORA_PORT`.

[Local setup](../README.md#local-development-on-macos) · [Architecture](../docs/ARCHITECTURE.md)
