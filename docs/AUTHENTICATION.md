# Authentication and authorization

Step 4 introduces Keycloak 26.8.3 and OpenID Connect for Next.js, Android and iOS, and FastAPI. Keycloak owns passwords, verification, recovery and realm roles. The application uses the verified issuer and subject to find a PostgreSQL profile and evaluates roles and account status on every protected API request.

## Architecture and trust boundaries

```mermaid
flowchart LR
    Browser -->|"Opaque session cookie"| Web[Next.js server]
    Browser <-->|"Hosted sign-in, registration and recovery"| KC[Keycloak]
    Web <-->|"Authorization code, PKCE, refresh"| KC
    Mobile[Expo native app] <-->|"System browser and PKCE"| KC
    Web -->|"Bearer access token"| API[FastAPI]
    Mobile -->|"Bearer access token"| API
    API -->|"JWKS"| KC
    API --> AppDB[(fixora_ai)]
    KC --> IdentityDB[(fixora_identity)]
```

Development uses a single PostgreSQL instance with two isolated databases and separate restricted logins. `keycloak-db-init` provisions the identity database idempotently, including when a Step 3 volume already exists. The application and migration roles cannot connect to the identity database, and its owner cannot connect to the application database. `keycloak` imports the checked-in development realm on its first startup and persists changes in PostgreSQL. Health is checked on Keycloak's internal management port 9000.

The web's confidential OAuth client runs in Next.js route handlers using `openid-client`. A bounded in-process session store holds tokens, rotates session identifiers and serializes refresh attempts. The browser receives opaque HttpOnly, SameSite=Lax cookies. HTTPS sets the Secure flag and `__Host-` cookie prefix. Auth initiation, logout and profile writes require the exact web origin, with session-bound CSRF tokens for authenticated writes. Server-side protected pages and profile operations call FastAPI with the user's access token.

Expo AuthSession uses the system browser and public-client PKCE. The native session controller validates callback state and ID-token nonce, stores its credentials using Expo SecureStore, restores them on startup, refreshes before expiration and clears them on logout or terminal refresh failure. Protected navigation waits for authentication. FastAPI independently verifies access tokens from either client.

### Web sign-in

```mermaid
sequenceDiagram
    participant B as Browser
    participant W as Next.js
    participant K as Keycloak
    participant A as FastAPI
    participant D as PostgreSQL application DB
    B->>W: POST login with same-origin form
    W->>W: Create state, nonce, PKCE verifier
    W-->>B: Opaque transaction cookie and redirect
    B->>K: Hosted login or registration
    K-->>B: Redirect with code and state
    B->>W: GET callback
    W->>K: Exchange code with verifier and client authentication
    K-->>W: Access, refresh and ID tokens
    W->>A: GET users/me with access token
    A->>K: Fetch signing keys as needed
    A->>D: Idempotently provision or load profile
    A-->>W: Profile and roles
    W-->>B: HttpOnly session cookie and protected page
```

### Native sign-in

```mermaid
sequenceDiagram
    participant N as Expo app
    participant S as System browser
    participant K as Keycloak
    participant A as FastAPI
    participant H as SecureStore
    N->>S: Open authorization with state, nonce and PKCE
    S->>K: Hosted sign-in or registration
    K-->>S: Redirect to fixora-ai://auth/callback
    S-->>N: Return code and state
    N->>K: Exchange code using PKCE verifier
    K-->>N: Access, refresh and ID tokens
    N->>N: Check callback state and ID-token nonce
    N->>H: Store credentials
    N->>A: GET users/me with access token
    A-->>N: Profile and roles
```

## Realm and clients

The [development realm template](../infrastructure/keycloak/fixora-realm.json) defines `fixora`. Public registration is enabled, email is the sign-in name, duplicate emails are disabled, and email verification is required. Passwords require at least 12 characters, differ from the username and cannot repeat the three most recent passwords. Brute-force protection begins after five failures and delays repeated attempts. Keycloak hosts registration, email verification, login and password recovery.

| Client | Type | Redirect | Post-logout redirect |
| --- | --- | --- | --- |
| `fixora-web` | Confidential, server-side client secret, S256 PKCE | `${FIXORA_WEB_ORIGIN}/api/auth/callback` | `${FIXORA_WEB_ORIGIN}/` |
| `fixora-mobile` | Public, S256 PKCE | `fixora-ai://auth/callback` | `fixora-ai://auth/logout` |
| `fixora-api` | Bearer-only API audience | None | None |

Web origins contain only the configured web origin. Both interactive clients disable implicit flow, direct password grants and service accounts. The audience mapper adds `fixora-api` to access tokens and the `basic` default client scope adds the stable subject claim used for profile mapping. Identity tokens are rejected by FastAPI. The mobile application's public configuration contains only its API and issuer URLs. [Keycloak subject claim configuration](https://www.keycloak.org/docs/26.8.3/upgrading/#_sub_claim_is_added_to_access_token_via_protocol_mapper)

### Permissions

| Realm role | Own profile and auth status | Admin access check | Future scope |
| --- | --- | --- | --- |
| `user` | Yes | No | Own devices, diagnoses and repair sessions |
| `technician` | Yes | No | Authorized assigned repair work and verified outcomes |
| `supplier` | Yes | No | Authorized spare parts and inventory |
| `admin` | Yes | Yes | Authorized application administration |

Public registration receives the `user` role through the default realm role. Keycloak infrastructure operators assign privileged roles after appropriate identity and professional verification. Application roles grant no Keycloak infrastructure administration rights. A user can hold multiple realm roles. The Step 4 admin page and endpoint are a minimal access check. Future domain permissions require resource-level authorization in their respective backend modules.

## API and profile storage

| Method and route | Behavior |
| --- | --- |
| `GET /api/v1/users/me` | Load or provision the current user's profile and return effective roles |
| `PATCH /api/v1/users/me` | Update own `display_name` and `preferred_language` (`en`, `ta`, `si`) |
| `GET /api/v1/auth/status` | Return authenticated status, subject and roles |
| `GET /api/v1/admin/access-check` | Require the `admin` role and an active application profile |

The endpoints return 401 for missing or invalid access tokens, 403 for forbidden identities or insufficient access, 422 for invalid profile writes, 429 for rate-limit violations and 503 when required verification keys or application services are unavailable. Health, readiness and version remain public. Bearer verification requires the trusted realm issuer, audience `fixora-api`, RS256 signature, valid expiration and time claims, bearer access token type, authorized client, a supported realm role and a verified email. JWKS keys are cached with a bounded refresh interval and refreshed when an unknown signing key is encountered.

Migration `0002` creates `fixora.user_profiles` with a generated UUID; the unique `(identity_issuer, identity_subject)` pair; verified email; display name; language; `active` or `disabled` account status; identity claims issuance time; and creation and modification timestamps. Provisioning uses an atomic conflict-aware insert so concurrent requests share one profile. Subsequent verified identity claims can update email, while user preferences are application-owned. Authentication roles are read from verified access tokens. Profile endpoints derive the target identity from the bearer token and reject extra writable fields. See [database infrastructure](DATABASE.md).

### Token lifecycle

| Item | Lifetime or behavior |
| --- | --- |
| Authorization code | 60 seconds, one use, bound to PKCE |
| Access token | 5 minutes |
| Keycloak session | 30 minutes idle, 8 hours maximum |
| Refresh token | Rotates, previous token reuse prohibited |
| Verification and recovery action token | 15 minutes |
| Web login transaction | 10 minutes |

The web and native clients handle expiration and request a fresh sign-in when the session cannot be refreshed. On logout they clear local session credentials and request Keycloak session termination. A previously issued JWT can remain valid for its remaining five-minute lifetime because the API verifies signatures and claims locally. Keycloak role changes take effect on subsequent issued tokens. Disabling the application profile rejects protected requests immediately regardless of a valid token. Disable the Keycloak account and revoke its sessions through authorized identity administration when identity access must also be withdrawn.

## Local setup on macOS

Start Docker Desktop. Install the versions of Node.js and uv listed in [README](../README.md). From the repository root on a new checkout, or with Step 3 database settings already present, run:

```sh
scripts/configure-auth.sh
docker compose --profile auth --profile auth-mail up --build --wait keycloak mailpit
uv sync --directory backend --locked --python 3.12
npm ci
uv run --directory backend --locked alembic upgrade head
```

The setup script generates independent random Keycloak database and bootstrap passwords and a shared confidential web secret. It writes private ignored settings files and preserves existing database credentials. If the auth settings are already configured, use the templates to align the existing files manually. Keep secrets out of Git and shell logs. On initial startup, `docker compose --profile auth ps` shows Keycloak's health and the completed initializer. On an existing identity volume, realm import preserves stored realm settings. Change redirects, SMTP or roles through authenticated administration instead of deleting the volume.

Start the backend and web in separate terminals.

```sh
uv run --directory backend --locked python -m app
npm run dev --workspace @fixora/web
```

Open [Fixora](http://localhost:3000), [Keycloak administration](http://localhost:8082/admin/) or [Mailpit](http://localhost:8025). Keycloak administration and Mailpit's inbox are loopback-only. Open **Register** from the Fixora login page and use the verification message in Mailpit. **Forgot password** opens the hosted recovery flow. Change SMTP values for a real provider and verify delivery separately. Mailpit captures local test mail without delivering it externally.

To stop authentication services while retaining data:

```sh
docker compose --profile auth --profile auth-mail stop keycloak mailpit
```

### Environment configuration

| Location | Variables | Purpose |
| --- | --- | --- |
| root `.env` | `FIXORA_KC_CONTAINER`, `FIXORA_KC_PORT`, `FIXORA_KC_ORIGIN`, `FIXORA_KC_ADMIN_ORIGIN` | Container name, loopback listener and canonical public/admin origins |
| root `.env` | `FIXORA_KC_DATABASE`, `FIXORA_KC_DB_USER`, `FIXORA_KC_DB_PASSWORD` | Identity database login, distinct from application runtime and migrations |
| root `.env` | `FIXORA_KC_ADMIN_USER`, `FIXORA_KC_ADMIN_PASSWORD` | Initial local Keycloak infrastructure administrator |
| root `.env` and web `.env.local` | `FIXORA_WEB_ORIGIN`, `FIXORA_WEB_CLIENT_SECRET` | Exact web origin and matching confidential secret |
| root `.env` | `FIXORA_KC_SMTP_HOST`, `FIXORA_KC_SMTP_PORT`, `FIXORA_KC_SMTP_FROM`, `FIXORA_KC_SMTP_AUTH`, `FIXORA_KC_SMTP_USER`, `FIXORA_KC_SMTP_PASSWORD`, `FIXORA_KC_SMTP_STARTTLS`, `FIXORA_KC_SMTP_SSL`, `FIXORA_MAIL_PORT` | Email transport and local inbox listener |
| root `.env` | `FIXORA_KC_LAN_BIND`, `FIXORA_KC_LAN_PORT` | Optional native-device proxy bind address and port |
| backend `.env` | `FIXORA_OIDC_ISSUER`, `FIXORA_OIDC_JWKS_URL` (optional) | Exact expected public issuer and trusted alternative JWKS endpoint |
| backend `.env` | `FIXORA_OIDC_JWKS_TTL_SECONDS`, `FIXORA_OIDC_JWKS_REFRESH_INTERVAL_SECONDS`, `FIXORA_AUTH_RATE_LIMIT_PER_MINUTE`, `FIXORA_AUTH_IP_RATE_LIMIT_PER_MINUTE` | Key refresh and protected-route rate limits |
| web `.env.local` | `FIXORA_OIDC_ISSUER`, `FIXORA_API_BASE_URL`, `FIXORA_WEB_ALLOW_INSECURE_HTTP` | Server-side OIDC and API configuration. HTTP is opt-in for local/private-network development only |
| mobile `.env.local` | `EXPO_PUBLIC_OIDC_ISSUER`, `EXPO_PUBLIC_API_BASE_URL` | Public native client origins reachable by the device |

Use the [root auth template](../.env.auth.example) and app-specific templates for defaults. The issuer must match the token's `iss` exactly, including scheme, host, port and `/realms/fixora`.

### Android and iOS development builds

The public client uses the registered custom scheme `fixora-ai`. Build and install the native development client because its URL scheme must be registered at the OS level. You need Xcode for iOS and Android Studio/SDK for Android. The local Mac and test phone must be on a trusted development LAN.

1. Find the Mac's Wi-Fi IPv4 address with `ipconfig getifaddr en0` or System Settings. Set `FIXORA_KC_LAN_BIND` to that exact IP in root `.env`, `FIXORA_KC_LAN_PORT=8083`, and `FIXORA_KC_ORIGIN=http://<mac-ip>:8083`. Keep `FIXORA_KC_ADMIN_ORIGIN=http://localhost:8082`.
2. Set backend and web `FIXORA_OIDC_ISSUER` and mobile `EXPO_PUBLIC_OIDC_ISSUER` to `http://<mac-ip>:8083/realms/fixora`. Keep the web origin at its configured host and port. Set backend `FIXORA_HOST=0.0.0.0` and mobile `EXPO_PUBLIC_API_BASE_URL=http://<mac-ip>:8000`.
3. Start `docker compose --profile auth --profile auth-mail --profile mobile-lan up --build --wait keycloak mailpit keycloak-mobile-proxy`. The optional proxy exposes only the Fixora realm routes and Keycloak's static resources on the chosen private address. Test issuer discovery and `/api/v1/health` from the phone's browser.
4. From `apps/mobile`, run `npx expo run:ios --device` or `npx expo run:android --device`, then `npx expo start --dev-client --lan`. Open the installed app and test login, registration, profile, restart, expiry and logout. Email verification links must use the same canonical issuer.
5. When finished, stop `keycloak-mobile-proxy`, restore the backend to `FIXORA_HOST=127.0.0.1`, restore Keycloak's loopback canonical origin and align the client issuer settings before restarting services. Changing the canonical issuer after real profiles exist changes the identity namespace, so use a stable canonical HTTPS issuer for durable environments.

Native bundle and protocol tests can establish application and OAuth behavior. Actual custom-scheme handling, storage behavior and system-browser return require physical Android and iOS development-build validation, which is still pending.

## Production requirements

- Deploy Keycloak in production mode with a canonical HTTPS hostname, trusted reverse proxy configuration, a private administration interface, protected secret injection and TLS-enabled PostgreSQL. The checked-in realm and Compose startup use development mode with HTTP; enforce realm HTTPS for production.
- Enforce HTTPS for public web, mobile issuer and API origins. Set `FIXORA_WEB_ALLOW_INSECURE_HTTP=false` and configure HTTPS-only `FIXORA_CORS_ORIGINS` (or an empty array). Use approved SMTP with TLS and authenticated delivery, and configure valid sender and recovery links. Apply a documented credential rotation and operator access policy.
- Use an externally coordinated session store and rate limiter for multi-instance web/API deployments. The current in-process session store and API limiter are scoped to one process, and a web restart invalidates its local sessions. Use trusted ingress IP forwarding and request limits.
- Audit privileged role changes and enforce appropriate identity verification for role grants. Restrict infrastructure administration separately. Protect both database backups, keys and access logs, and define retention and deletion procedures before release. Avoid sensitive data, authorization parameters and tokens in logs and traces.
- Review revocation and account disablement requirements for each protected operation. For future risk-sensitive operations requiring immediate identity revocation, add server-side session or token revocation checks as appropriate.

## Validation and troubleshooting

```sh
uv run --directory backend --locked pytest
scripts/test-database.sh
npm run test --workspace @fixora/web
npm run test --workspace @fixora/mobile
npm run build --workspace @fixora/web
npm run bundle:check --workspace @fixora/mobile
npx playwright install chromium
scripts/test-authentication.sh
```

The authentication script starts an isolated Compose project, random credentials and loopback ports, applies migrations, starts FastAPI and a production Next.js build, and uses a browser and API requests against actual Keycloak. It uses Mailpit for verification and password reset and exercises a native public-client protocol flow without a physical device. It removes only its disposable containers, network and database volume. Use `--identity-only` for infrastructure startup and isolation checks. If a local environment blocks Turbopack worker ports, run `FIXORA_WEB_BUILD_MODE=webpack scripts/test-authentication.sh` to use the supported webpack production build. The GitHub Actions application checks run these suites.

### Step 4 local validation

| Check | Result |
| --- | --- |
| Backend pytest | 71 passed, including 30 authentication tests |
| PostgreSQL integration on ARM64 | Six passed, including migrations, profile persistence, concurrency, account isolation and runtime privileges |
| Backend lint and formatting | Passed |
| Shared package health test | Passed |
| Next.js auth tests, lint, TypeScript | 10 tests passed and all checks passed |
| Next.js production build | Passed using webpack. Local Turbopack worker port binding was blocked by the execution environment |
| Mobile auth tests, TypeScript, Expo Doctor | 18 tests passed, typecheck passed and 20/20 Doctor checks passed |
| Android and iOS bundle exports | Passed |
| Disposable real Keycloak, PostgreSQL, Mailpit and browser integration on ARM64 | Passed registration, email verification, login, CSRF rejection, profile update, password reset, logout, native PKCE grant, bearer/ID-token separation, role enforcement, refresh rotation and residual JWT behavior |

Mail delivery was verified in the local Mailpit inbox. External SMTP delivery, physical Android and iOS authentication, and the hosted GitHub Actions run remain pending. The native integration exercises the actual public-client protocol against Keycloak, while device-specific system browser and SecureStore behavior are covered by unit tests and still require native device validation.

| Symptom | Check |
| --- | --- |
| Keycloak health fails | PostgreSQL health, the initializer status, the identity database credentials and available Docker memory. |
| Invalid redirect | Exact web origin, registered redirect and native scheme. Realm import does not replace an existing realm. |
| 401 or 503 from API | Canonical issuer, expected `fixora-api` audience, expiration, JWKS reachability and application database readiness. |
| 403 from API | Verified email, effective roles and application account status. |
| Email never arrives | SMTP host and port, TLS/auth settings and the local Mailpit inbox. Review safely redacted mail-service errors. |
| Native browser cannot return | Installed development build, app scheme registration, canonical issuer reachability and the private LAN proxy configuration. |
| Web session expires suddenly | Session lifetime, Keycloak session state, web-process restart or refresh failure. |

Local ARM64 identity startup measured about 516 MiB for Keycloak and 61 MiB for PostgreSQL just after ready. After the final real-service authentication run, a single `docker stats` sample measured 535.3 MiB for Keycloak (0.25% CPU) and 67.01 MiB for PostgreSQL (4.82% CPU). The Keycloak JVM uses `-Xms128m -Xmx512m`, with a 1 GiB container limit and a database pool of 2–10 connections. Images include ARM64 and AMD64 variants. Mailpit and the native-device proxy are optional Compose profiles. Observe usage with `docker stats --no-stream`.

Official references for [Keycloak realm import](https://www.keycloak.org/server/importExport), [hostname setup](https://www.keycloak.org/server/hostname), [reverse proxy](https://www.keycloak.org/server/reverseproxy), [Expo authentication](https://docs.expo.dev/guides/authentication/), [Expo SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/) and [OAuth security best current practice](https://www.rfc-editor.org/rfc/rfc9700).
