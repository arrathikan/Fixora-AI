# Versioned application API

FastAPI exposes OpenAPI documentation at `/docs` in local development. Version 1 endpoints use bearer access tokens from the configured Keycloak realm for protected resources. Resource IDs use generated UUIDs and are scoped to the active account. The success/error envelope includes a request ID, while successful passport deletions use HTTP 204.

## System and accounts

| Method | Route |
| --- | --- |
| GET | `/health`, `/api/v1/health`, `/api/v1/ready`, `/api/v1/version` |
| GET | `/api/v1/users/me`, `/api/v1/auth/status` |
| PATCH | `/api/v1/users/me` |
| GET | `/api/v1/admin/access-check` (administrator role) |

See [authentication](AUTHENTICATION.md) and [database infrastructure](DATABASE.md).

## Devices and passports

| Method | Route |
| --- | --- |
| GET, POST | `/api/v1/devices` |
| GET, PATCH, DELETE | `/api/v1/devices/{device_id}` |
| GET | `/api/v1/devices/{device_id}/passport` |
| POST | `/api/v1/devices/{device_id}/passport/records` |
| DELETE | `/api/v1/devices/{device_id}/passport/records/{record_id}` |

See [device registration and passports](DEVICE_PASSPORT.md) for payloads, permissions, model matching and deletion.

## Live transport sessions

All operations require authentication and an active profile. Session control and session metadata are restricted to the owner, even for an application administrator.

| Method | Route | Response |
| --- | --- | --- |
| POST | `/api/v1/live/sessions` | 201, created session |
| GET | `/api/v1/live/sessions?limit=20&offset=0&device_id={uuid}` | Paginated session list, optional device filter |
| GET | `/api/v1/live/sessions/{session_id}` | Session metadata |
| POST | `/api/v1/live/sessions/{session_id}/connection-ticket` | Short-lived ticket and expiry |
| POST | `/api/v1/live/sessions/{session_id}/pause` | Paused metadata |
| POST | `/api/v1/live/sessions/{session_id}/resume` | Active metadata |
| POST | `/api/v1/live/sessions/{session_id}/end` | Terminal metadata, idempotent |
| WebSocket | `/api/v1/live/ws/{session_id}` | [Version 1 media protocol](MEDIA_PROTOCOL.md) |

Creation requires `device_id`, `client_platform` (`web`, `ios`, or `android`), `camera_consent` and `microphone_consent`. At least one source must be consented to. The platform must correspond to the authorized web or native OIDC client. Session results include `id`, `device_id`, status, platform, consent flags, server-provided start/connection/end timestamps, termination reason, creation/update timestamps and expiration timestamp. Optional `ai_consent` defaults to `false`. If enabled, optional `ai_language` (`en`, `ta`, `si`) selects the AI conversation language, defaulting to the preferred profile language. The response includes `ai_consent`, `ai_language`, `ai_provider`, `ai_model`, `ai_connections`, `ai_input_tokens`, `ai_output_tokens`, and `ai_total_tokens`. AI processing is described in [multimodal AI](MULTIMODAL_AI.md). The optional end reason is `user_ended` or `cancelled`.

Session collection results contain `items`, `total`, `limit` and `offset`. The default limit is 20, maximum 100. A foreign device/session yields 404. A conflicting ongoing session or illegal state transition yields 409. Invalid request payloads yield 422. Authentication or role failure yields 401 or 403. Limits and dependency failures yield 429 or 503 as appropriate. Connection authorization and media errors follow the media protocol rather than the HTTP envelope.
