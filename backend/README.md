# Backend

Reserved for the modular FastAPI application. The directories define planned boundaries.

- `app/api` holds HTTP and live session transport adapters.
- `app/core` holds configuration and shared policy primitives.
- `app/models` holds persistence mappings.
- `app/schemas` holds request, response and event contracts.
- `app/repositories` holds persistence adapters and queries.
- `app/services` holds application services and state transitions.
- `tests` holds unit and integration tests.

[Architecture](../docs/ARCHITECTURE.md)
