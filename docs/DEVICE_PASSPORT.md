# Device registration and digital device passport

Step 5 gives authenticated owners a private device collection and a persistent record of their own observations, maintenance and repair work. FastAPI uses the account UUID established in [Step 4](AUTHENTICATION.md) to scope every device and passport request. The web and native apps use the same versioned API.

## Registration and history

An owner opens **My Devices** and registers a device by category, manufacturer and model. Variant, nickname and purchase date are optional. The nickname helps distinguish multiple units of the same model. Registration creates a digital passport that can be opened, edited or deleted. Owners can add dated observations, maintenance entries or repair notes and remove individual entries.

The categories are `monitor`, `printer`, `computer`, `phone`, `tablet`, `appliance` and `other`. Manufacturer and model are user-supplied labels. Exact model and variant matching is performed by the backend. The app displays the model match result and the availability of live guidance.

Passport history entries are explicitly marked `owner_reported`. A repair note is a record of what the owner reports happened. Automated diagnosis, live repair activity, verified outcomes and procedure citations are planned for later stages. No session summary or certification is fabricated from a manual entry.

Step 6 also shows associated live transport sessions, retrieved through the owner-scoped session collection with a device filter. These entries display connection and termination metadata independently of owner-reported history. They are not verified repair outcomes. Deleting a device cascades to its transport-session metadata. [Live media streaming](LIVE_MEDIA_STREAMING.md)

## Architecture and ownership

```mermaid
flowchart LR
    Web[Next.js web] -->|"Server-side access token"| API[FastAPI]
    Mobile[Expo mobile] -->|"Bearer access token"| API
    API --> Identity["Verified active account"]
    Identity --> Service["Device and passport services"]
    Service --> Repo["Owner-scoped repositories"]
    Repo --> Profiles[(user_profiles)]
    Repo --> Devices[(devices)]
    Repo --> Records[(passport_records)]
    Repo --> Registry[(device_model_registry)]
```

Each device belongs to exactly one application profile. The profile is obtained from the already verified OIDC issuer and subject. All application roles operate on their own devices through these endpoints. The Step 4 administrator access check grants no implicit access to another owner's devices or passport history. PostgreSQL foreign keys enforce record ownership through the device and cascade deletion from the device to its records.

Only the application migration or authorized catalog operator can populate or withdraw reviewed model entries. The runtime database role reads the model registry. The public API accepts user-supplied identification details and derives match state from the registry.

## Model eligibility

| Match | Meaning |
| --- | --- |
| `unreviewed` | No exact reviewed model and variant match is available. |
| `ambiguous` | The model family is known but a required variant could not be established. |
| `matched` | Exact category, manufacturer, model and variant match a reviewed registry entry. |
| `withdrawn` | The exact matching registry entry has been withdrawn. |

The registry starts empty because no exact manufacturer model and variant has been approved for the pilot. User registration can still preserve a device's history. All Step 5 responses set `guidance_eligible` to `false`. A reviewed model by itself does not authorize a task. Future procedure and source approval, model and task matching, consent, and safety checks are required before live guidance may start. See [MVP eligibility](MVP_SCOPE.md) and the [safety policy](SAFETY_AND_PRIVACY.md).

## API reference

All routes require a verified Keycloak access token and an active application profile. Responses use the existing `data`, `error` and `request_id` envelope. Successful deletes return HTTP 204 with no body.

| Method and endpoint | Behavior |
| --- | --- |
| `GET /api/v1/devices` | List the current owner's devices, paginated. |
| `POST /api/v1/devices` | Register an owned device and return its passport identity. |
| `GET /api/v1/devices/{id}` | Read one owned device. |
| `PATCH /api/v1/devices/{id}` | Edit allowed device metadata. |
| `DELETE /api/v1/devices/{id}` | Delete an owned device and its passport entries. |
| `GET /api/v1/devices/{id}/passport` | Read the device and its paginated history. |
| `POST /api/v1/devices/{id}/passport/records` | Append an owner-reported maintenance, repair or observation entry. |
| `DELETE /api/v1/devices/{id}/passport/records/{record_id}` | Delete one entry from the owned device's passport. |

Devices and passport history accept `limit` (default 20, maximum 100) and `offset` (default 0). List data contains `items`, `total`, `limit`, `offset`. Passport data contains `device`, `records`, `total`, `limit`, `offset`.

### Device inputs

| Field | Requirements |
| --- | --- |
| `category` | One of the seven categories above. |
| `manufacturer` | Required, 1–100 characters. |
| `model` | Required, 1–120 characters. |
| `variant`, `nickname` | Optional, up to 120 characters each. |
| `purchase_date` | Optional ISO calendar date (`YYYY-MM-DD`), through the current UTC date. |
| `client_request_id` | Optional UUID for idempotent retry of creation. |

Response fields include a generated UUID `id`, the saved metadata, server-derived `model_match` and `guidance_eligible`, and creation and update timestamps. Patch accepts editable metadata only. Optional values can be cleared. Account identity, record IDs, model approval and eligibility are server-controlled.

### Passport inputs

`kind` is one of `maintenance`, `repair` or `observation`. `title` is required and limited to 120 characters, `notes` is optional and limited to 1,000 characters, and `occurred_on` is a date through the current UTC date. An optional `client_request_id` permits idempotent creation. The service supplies `id`, `source: owner_reported` and `created_at`. Owners can delete a record and enter a corrected one.

The same scoped client request ID and original creation payload can safely be retried while the row exists. Reusing that key with different creation inputs returns 409. Equal device descriptions are allowed so a user can register separate physical units. Missing or invalid tokens receive 401. Disabled accounts receive 403. Unknown and foreign resource IDs receive 404 so owners cannot discover another account's records through ID probing. Invalid text, dates and extra writable fields receive 422. Rate and service failure handling uses the existing authentication and error layers.

## Privacy and deletion

The passport stores identification labels, optional purchase date and user-entered maintenance history. Serial numbers, IMEI, media attachments and ownership documents are outside this stage. Keep personal identifiers and sensitive content out of device nicknames and notes. The web sends protected mutations through same-origin, CSRF-checked server handlers. The mobile app uses its authenticated session directly.

Deleting a device requires confirmation in the clients and immediately deletes the device and its associated passport entries from the application database. Deleting an entry removes only that entry. Requests for a deleted device return 404. Device/profile relational cleanup is transactional. Production backup expiry, restored-backup deletion reconciliation and account deletion operations remain governed by the [privacy policy](SAFETY_AND_PRIVACY.md) and the release gates. Store backups in protected infrastructure and restrict access to lifecycle operators.

## Run and test locally

Follow [authentication setup](AUTHENTICATION.md#local-setup-on-macos) to start Keycloak, PostgreSQL and the clients. Apply the new migration to your existing development database:

```sh
uv run --directory backend --locked alembic upgrade head
```

Sign in with a verified account. Open **My Devices** in the web navigation or installed native client. Register a device with a representative model, open its passport, update its details and add a maintenance entry. Refresh the application and confirm the entry persists. Remove the entry or delete the device from its passport after confirming the operation.

```sh
uv run --directory backend --locked pytest
scripts/test-database.sh
npm run test --workspace @fixora/web
npm run lint --workspace @fixora/web
npm run typecheck --workspace @fixora/web
npm run build --workspace @fixora/web
npm run test --workspace @fixora/mobile
npm run typecheck --workspace @fixora/mobile
npm run bundle:check --workspace @fixora/mobile
scripts/test-authentication.sh
```

The database suite uses a disposable PostgreSQL cluster with the restricted runtime and migration roles. The real browser suite starts isolated Keycloak, Mailpit, PostgreSQL, FastAPI and Next.js and exercises authenticated device registration and history. It checks owner isolation and deletion, and leaves local development data untouched. Physical Android and iOS device authentication and passport interaction still require manual validation using a native development build.

### Local validation

| Check | Result |
| --- | --- |
| Backend unit tests, Ruff lint and format | 71 tests passed, lint and format passed |
| PostgreSQL integration on ARM64 | 7 passed, including device/profile ownership, registry permissions, concurrent registration, history and cascade deletion, migration rollback and restart |
| Shared contract and health tests | 4 passed |
| Web tests, typecheck and lint | 11 passed, typecheck and lint passed |
| Next.js production webpack build and live browser integration | Passed, including real Keycloak accounts, device registration, editing, history, CSRF, idempotency and cross-owner deletion checks |
| Mobile tests and TypeScript | 19 passed, typecheck passed |
| Android and iOS bundle exports | Passed |

The final local end-to-end Docker sample was 554.5 MiB for Keycloak and 68.42 MiB for PostgreSQL. Test data and disposable volumes were removed. Native hardware testing remains pending.
