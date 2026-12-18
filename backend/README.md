# Backend

FastAPI provides liveness, database readiness, and version endpoints. It validates configuration, includes a request ID in response envelopes and the `X-Request-ID` header, and uses structured request logs without query strings or request bodies.

| Endpoint | Result |
| --- | --- |
| `GET /health`, `GET /api/v1/health` | HTTP 200 when the application can handle the request, independent of PostgreSQL availability. |
| `GET /api/v1/ready` | HTTP 200 after a database connectivity check, or HTTP 503 when connectivity is unavailable. |
| `GET /api/v1/version` | The configured application name and version and API version `v1`. |
| `GET /docs`, `GET /openapi.json` | Interactive documentation and the OpenAPI description. |

Successful responses contain `data`, `error: null`, and `request_id`. Handled failures use the same envelope with `data: null` and an error code and message.

`app/api` contains routes, `app/core` holds backend settings and middleware, `app/db` holds the shared async engine, session dependency, credentials settings, and model metadata, and `app/schemas` defines response types. `alembic` holds database migrations. Business models, repositories, and services are reserved for later phases.

Run from this directory with `uv sync --locked --python 3.12` and `uv run --locked python -m app`. When using Uvicorn directly, point it at `app.main:create_app --factory` and set `--host` and `--port` explicitly. The module launcher uses `FIXORA_HOST` and `FIXORA_PORT`.

[Local setup](../README.md#local-development-on-macos) · [Database setup and integration tests](../docs/DATABASE.md)
