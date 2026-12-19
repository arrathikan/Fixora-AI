# Fixora Live media streaming

Step 6 builds a transport session associated with an owned device. It provides permission-controlled camera and microphone capture, sampled frames, audio input, a server-generated test tone and session metadata. The development transport consumes media transiently. Approved repair guidance and multimodal AI are later stages.

## Architecture

```mermaid
flowchart LR
    Web[Next.js browser] -->|"Same-origin CSRF-checked REST"| BFF[Next.js server]
    BFF -->|"Keycloak bearer token"| API[FastAPI REST]
    Mobile[Expo development build] -->|"Keycloak bearer token"| API
    API -->|"Verified active account and owner"| DB[(PostgreSQL)]
    Web <-->|"Binary media and control over WebSocket"| Gateway[FastAPI live gateway]
    Mobile <-->|"Binary media and control over WebSocket"| Gateway
    API --> Tickets["Short-lived single-use tickets"]
    Gateway --> Tickets
    Gateway -->|"Bounded per-connection queues"| Adapter[Transport-only adapter]
    Adapter -.-> Future["Future multimodal provider"]
    Gateway -->|"Lifecycle metadata only"| DB
```

The clients share a versioned protocol and connection controller. REST initializes a session, returns durable metadata and issues the next connection ticket. The native client uses its authenticated API transport. The web authenticates its mutation requests through the authenticated Next.js server using origin and CSRF checks. The browser and native app then establish the media WebSocket directly with FastAPI. The underlying network connection can later be replaced by a WebRTC transport if measured latency, throughput or media-quality requirements justify it.

### Session lifecycle

```mermaid
stateDiagram-v2
    [*] --> created
    created --> connecting: issue ticket
    connecting --> active: authenticate and claim socket
    active --> paused: pause
    paused --> active: resume
    active --> disconnected: connection lost
    paused --> disconnected: connection lost
    disconnected --> reconnecting: fresh ticket
    reconnecting --> active: connection recovered
    reconnecting --> paused: recover paused state
    created --> cancelled: cancel
    active --> completed: end
    paused --> completed: end
    disconnected --> completed: end via REST
    disconnected --> expired: reconnect deadline
    active --> expired: duration deadline
    active --> failed: account disabled
    completed --> [*]
    cancelled --> [*]
    expired --> [*]
    failed --> [*]
```

Every session stores server timestamps, registered device, account ownership, client platform, consent flags and the termination outcome. A partial unique index and transactional account lock allow one nonterminal session per owner. A persisted connection identifier prevents a stale socket from modifying a later connection. Terminal sessions cannot reopen. Ending an already terminal session returns its existing metadata. Deleting an owned device also deletes its session history.

The session may reconnect after temporary connection loss while within its absolute duration and reconnect deadlines. Paused state persists across disconnect. Capture stops on pause, disconnect, end, page or app departure and the clients present the actual connection state. A fresh ticket is required for each reconnect. Client retry delays use exponential backoff and jitter with a maximum of five consecutive reconnection attempts. The clients bound unacknowledged media to eight audio chunks and one image, with no replay queue. Browser capture also checks `WebSocket.bufferedAmount` where available.

### Authorization and retention

A verified active application profile may create a session for its own device with explicit consent for at least one source. Server-side role and owner checks apply to every session request and socket claim. A transport-only session may be used for an owned unreviewed device. This creates no eligibility for approved repair instructions. The registry and future reviewed procedures still govern that capability.

The first WebSocket message carries a short-lived ticket. Tickets bind an authorized session, account, platform and access-token expiration and are consumed once. URLs carry only the opaque session UUID. Browser origins must match the configured origin allowlist. Native connections may omit the Origin header or use the gateway's own origin. Public deployments require HTTPS and WSS. Keycloak email verification and application role validation remain required. The gateway checks the application account and session periodically, and closes when authorization expires or the application account is disabled. Keycloak-only account changes or token revocation are enforced when current JWT authorization expires and the client needs a fresh ticket. The media gateway stores tickets and connection state in one serving process, requiring coordinated ticket and session routing before a multi-instance deployment.

Raw media is processed in memory and discarded. The database stores session metadata, without audio, images, transcriptions or repair outcomes. Routine metrics contain only counts, timing and error categories. The local test adapter produces a short known tone on explicit request in development and test environments. It sends no user media to an external provider.

## Capture and playback

| Platform | Camera | Microphone and playback |
| --- | --- | --- |
| Web | Browser `getUserMedia`, live video preview, one sampled JPEG per second resized through a canvas | Separate audio permission, `AudioContext` and `AudioWorklet`, PCM16 conversion and bounded buffer playback |
| Android and iOS | VisionCamera 5.2.5 frame output, worklets and Nitro Image conversion to in-memory JPEG at a low sampling rate | React Native Audio API 1.0.2 raw sample callbacks, mono PCM16 conversion and in-memory audio buffer playback |

The web asks for independent camera and microphone permissions and captures from a secure context. `localhost` is suitable for desktop development. Select a front or rear camera where supported. The capture pipeline bounds frames to 640 × 480 and 192 KiB compressed data. Audio uses 16 kHz mono, signed 16-bit little-endian PCM. Input chunks represent 20–100 ms. The playback path also uses PCM16 at 16 kHz, and queues only a short window. Browser autoplay restrictions require a user action to prepare playback. Camera and audio input are stopped independently. See [media framing](MEDIA_PROTOCOL.md).

VisionCamera uses actual native frame buffers and a worklet, with native conversion to a compressed image. The audio library provides actual recording buffer callbacks and playback from in-memory PCM, with 40 ms native input chunks. Expo SDK 58 uses the compatible Reanimated 4.7.1 and Worklets 0.13.3 versions throughout the native dependency tree. These packages require an installed Expo development build. The user-facing app remains foreground-only, and native media permissions are generated from Expo configuration. iOS declares camera and microphone usage descriptions and local network access. Android declares camera and recording permissions and explicitly removes legacy external storage permissions. Test-tone playback stops microphone capture to avoid feedback. The native implementation and bundle exports require physical-device validation before the feature can be declared verified on iPhone or Android.

Official documentation consulted for [browser media permission](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia), [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet), [VisionCamera frame output](https://visioncamera.margelo.com/docs/frame-output), [VisionCamera frame conversion](https://visioncamera.margelo.com/api/react-native-vision-camera/hybrid-objects/FrameConverter) and [React Native Audio API recorder](https://docs.swmansion.com/react-native-audio-api/docs/inputs/audio-recorder/).

## Local development

Follow [authentication setup](AUTHENTICATION.md) to configure PostgreSQL, Keycloak and Mailpit. Install locked dependencies and apply migrations:

```sh
uv sync --directory backend --locked --python 3.12
npm ci
docker compose --profile auth --profile auth-mail up --build --wait keycloak mailpit
uv run --directory backend --locked alembic upgrade head
```

Start FastAPI and Next.js in separate terminals.

```sh
uv run --directory backend --locked python -m app
npm run dev --workspace @fixora/web
```

Sign in, register a device under My Devices and open **Live Repair**. Select a device, review the media notice, grant camera and microphone permissions and choose **Start Live Session**. The connection indicator and accepted-media counters reflect real server events. Use pause, resume, mute, camera switching, camera disable and the optional test audio control. Finish the session and review its metadata in Repair History and its device passport.

For a physical iPhone or Android phone, follow the [trusted LAN identity setup](AUTHENTICATION.md#android-and-ios-development-builds) and use a native development build. The backend and canonical Keycloak issuer must be reachable on the same network. Use the private LAN address in the mobile API configuration, restart the development server and rebuild after changing native libraries or permissions.

```sh
cd apps/mobile
npx expo run:ios --device
# On an Android development machine with its SDK configured:
npx expo run:android --device
npx expo start --dev-client --lan
```

The phone's loopback address refers to the phone. Use the documented restricted Keycloak LAN proxy and temporarily bind FastAPI to the trusted local network. Deployed environments require HTTPS/WSS.

## Session settings

| Setting | Default |
| --- | --- |
| `FIXORA_LIVE_SESSION_MAX_SECONDS` | 1800 (30 minutes) |
| `FIXORA_LIVE_TICKET_SECONDS` | 30 |
| `FIXORA_LIVE_HEARTBEAT_TIMEOUT_SECONDS` | 30 |
| `FIXORA_LIVE_RECONNECT_TIMEOUT_SECONDS` | 120 |
| `FIXORA_LIVE_MAX_CONNECTIONS` | 32 |
| `FIXORA_WEB_LIVE_API_ORIGIN` | Browser-reachable gateway origin, defaults to the public API URL |
| `FIXORA_WEB_LIVE_SAMPLE_INTERVAL_MS` | 1000, constrained to 1000–10000 |

The current WebSocket gateway and ticket store are process-local. Use one backend process for active development media sessions. Set production transport and proxy limits to the media protocol bounds. Resource consumption and transport latency should be reassessed under concurrent real traffic before scaling.

## Testing and troubleshooting

```sh
uv run --directory backend --locked pytest
scripts/test-database.sh
npm test
npm run test --workspace @fixora/web
npm run test --workspace @fixora/mobile
npm run typecheck --workspace @fixora/web
npm run typecheck --workspace @fixora/mobile
npm run build --workspace @fixora/web
npm run bundle:check --workspace @fixora/mobile
scripts/test-authentication.sh
```

The isolated real-service integration uses Chromium's generated media devices for camera/audio and a known test tone. The direct public-client protocol test uses synthetic PCM. These checks test the capture and transport paths without accessing personal media. Physical camera, microphone, native audio routing, interruptions, camera switching and background behavior must be exercised independently on each device.

### Step 6 validation results

Local validation completed on Apple Silicon using Docker `linux/aarch64`, PostgreSQL 17.12, Python 3.12.12 and Node.js 26.14.0.

| Check | Result |
| --- | --- |
| Backend pytest | 76 passed |
| Real PostgreSQL, Uvicorn WebSockets and migrations | 8 passed, including migration downgrade/re-upgrade and persistence across restart |
| Shared protocol and contract tests | 9 passed |
| Next.js tests | 18 passed |
| Expo mobile tests | 23 passed |
| Backend Ruff lint and formatting | Passed |
| Next.js lint, TypeScript, production Turbopack build | Passed |
| Mobile TypeScript and Expo Doctor | Passed, 20/20 Doctor checks |
| Android and iOS JavaScript bundle exports | Passed, native permissions verified by Expo config introspection |
| Keycloak and Chromium real-service integration | Passed email verification, password reset, PKCE, owner isolation, device passport CRUD, live media, CSRF, pause/resume, reconnection and media-track cleanup |
| Public-client WebSocket protocol | Passed real Keycloak token, ticket replay rejection, PCM acknowledgement, malformed-packet rejection, test audio, heartbeat and owner-scoped session control |
| Physical hardware and hosted Step 6 CI | Pending |

The final Chromium fixture run received its first image and audio acknowledgements 1,222 ms after the start action. Gateway metrics for the two browser connections are shown below. Counters include received valid media packets. No packets were dropped in this run, and all opened media tracks ended on pause, network interruption and session termination.

| Metric | Initial connection | Reconnection |
| --- | ---: | ---: |
| Duration | 7.49 s | 1.46 s |
| Image frames | 4 | 1 |
| Audio chunks | 206 | 62 |
| Inbound media wire bytes | 163,669 | 47,841 |
| Inbound bytes per second | 21,848 | 32,751 |
| Dropped image/audio packets | 0 / 0 | 0 / 0 |
| Peak input queue occupancy | 1 / 9 | 1 / 9 |
| Mean client-clock packet age | 21.8 ms | 21.2 ms |

The age measurement uses the difference between capture timestamps and server reception times, with the browser and gateway on the same host. Session duration includes pauses and controls, so throughput reflects the whole connection interval. These are fixture measurements on a single host. Concurrent-load testing, sustained physical-device performance and network round-trip latency measurements remain pending. At the end of the integration run, Docker reported Keycloak at 539.3 MiB and 0.44% CPU, and PostgreSQL at 71.02 MiB and 0.04% CPU. The separate database restart check reported PostgreSQL at 19.31 MiB and 0.05% CPU. These observations are point-in-time measurements. Backend process-level resource utilization was not measured.

The original Step 6 npm installation succeeded. npm audit reported three moderate advisories involving Expo, `@expo/fingerprint` and `minimatch`. Subsequent [Step 6 comprehensive verification](STEP_6_VERIFICATION.md) switches the Uvicorn transport to Sans-I/O, validates disconnect cleanup, and records a sustained streaming measurement.

| Symptom | Check |
| --- | --- |
| Camera or microphone permission denied | Browser site permissions, native OS permissions and the origin's secure-context status. Retry the explicit permission action. |
| Live connection rejected | Current account, owned device, exact browser origin, session state and fresh ticket. End an existing session if necessary. |
| No incoming test audio | Use the explicit playback action, confirm output routing and audio session permission. Test tone availability depends on the development or test environment. |
| Frames or microphone acknowledgements stop | Check actual network reachability, permission and enabled state, WebSocket state and gateway limits. A paused or disconnected session sends no media. |
| Network interruption | Reconnect obtains a fresh ticket while the server session remains valid. Restore capture only through permitted controls. |
| Native module missing | Rebuild the Expo development client after dependency or native permission changes. |

Step 7 can connect an approved multimodal provider by implementing `MediaAdapter` in `backend/app/live/adapter.py`. The interface starts and closes a provider session, consumes typed input media, streams output events, and cancels outstanding responses. The gateway handles input and output in separate tasks and frames `AudioOutput` events for the existing clients. Additional provider event types can be introduced when their consumer and safety behavior are defined. The application will mediate guidance, safety and procedure eligibility before delivering future actionable results.
