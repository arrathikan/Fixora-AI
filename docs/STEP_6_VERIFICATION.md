# Step 6 comprehensive verification

Verification branch `feature/step6-verification`, based on merged Step 6 commit `9e74ac7`. The work covers the existing Steps 1–6 and the live-media acceptance criteria. Test accounts and media fixtures run in randomly named disposable PostgreSQL and Keycloak projects. Development data is preserved.

**Overall status: PARTIAL PASS.** All executed automated test cases passed after remediation. The provider-neutral transport is ready for development of Step 7. Native hardware acceptance remains pending, and the device management features absent from the baseline remain outside this verification.

## Service checks

The existing Fixora processes were identified by working directory, and Docker services were identified by their Compose project and service labels. All were healthy before verification. Alembic reported revision `0004 (head)`. The separate integration script starts a fresh database, identity service, restricted Keycloak proxy, backend and production Next.js instance with isolated loopback ports.

| Development service | Port | Observed health |
| --- | ---: | --- |
| PostgreSQL | 5435 | Docker healthy, application readiness HTTP 200 |
| Keycloak | 8082 | Docker healthy, realm discovery HTTP 200 |
| Mailpit | 8025 | Docker healthy, API HTTP 200 |
| FastAPI | 8000 | Health, readiness, version HTTP 200 and six live REST paths in OpenAPI |
| Next.js | 3000 | HTTP 200, process belongs to `apps/web` |
| Expo Metro | 8081 | HTTP 200, `packager-status:running`, process belongs to `apps/mobile` |

Host is Apple Silicon with Docker `linux/aarch64`, Node.js 26.14.0, Python 3.12.12 and PostgreSQL 17.12. Required environment files and locked dependencies were present. Credentials were checked without printing values. After the final isolated runs, the regular Fixora backend was gracefully restarted using the corrected code, after verifying zero outstanding active development sessions. All six regular services again passed their health checks. Docker reported zero remaining disposable test containers or volumes.

## Bugs reproduced and addressed

| Finding and root cause | Fix | Verification |
| --- | --- | --- |
| The isolated authentication startup failed with `port is already allocated`. A dynamically assigned Compose port consumed a port selected earlier for Keycloak from the ephemeral range. | `scripts/test-authentication.sh` selects distinct, checked loopback ports below the common dynamic allocation range. | The isolated environment subsequently started successfully. |
| Sending a WebSocket payload one byte above the maximum closed the client with code 1009, but the persisted session remained active after five seconds. The legacy Uvicorn WebSocket close path delayed delivery of the disconnect to the application. | `backend/app/__main__.py` selects the Sans-I/O transport, with transport message-size enforcement and read flow control. `backend/app/live/gateway.py` preserves pending receive tasks during periodic state checks. The dependency minimum matches the validated, already locked Uvicorn 0.56.0. | Real socket regression now receives 1009 and observes the disconnected row within five seconds, then reconnects and successfully restarts the serving application. |
| The first 310-second generated-media soak received 202 acknowledged images. A strict one-frame token bucket dropped many legitimate near-one-second arrivals due to normal capture and scheduling jitter. | `backend/app/live/gateway.py` gives the bucket 100 ms of timing tolerance with a sustained refill of one frame per second and a single whole-frame burst. | A deterministic 299-second jitter sequence passes without drops and rejects an immediate repeat. Final soak results below. |
| The reusable web playback queue accepted an unsupported two-byte PCM payload although the transport minimum is 640 bytes. | `apps/web/src/lib/live-media.ts` uses the shared protocol sample rate and size constraints. | The expanded playback test first failed with one unexpected source, then passed with zero sources for all invalid lengths and valid PCM playback/cancellation retained. |

## Verification matrix

| Feature | Expected and observed behavior | Test method and evidence | Result |
| --- | --- | --- | --- |
| Registration, verification, login, logout, password recovery | Email delivery, hosted verification, profile provisioning, logout, protected pages and password reset | Real Keycloak, Mailpit and Chromium E2E | PASS |
| JWT and role authorization | Signed, verified bearer tokens, PKCE, role access checks, token expiry, cross-user isolation | Backend unit tests, real Keycloak public-client flow and authenticated WebSocket integration | PASS |
| Profile and device registration/editing/deletion | Owner-scoped persistence, history, protected updates and deletion | Real PostgreSQL, API and browser integration | PASS |
| Maintenance, observation and repair records | Owner-reported dated entries and idempotent record creation | Device passport API and browser regression | PASS |
| Device search, archive/restore, photo/document attachments | These operations are absent from the Step 5 API and UI. The passport supports listing, editing and deletion. | API routes, existing passport documentation and client inspection | NOT VERIFIED (not implemented in the baseline) |
| Camera permissions and preview | Controlled denial, explicit retry, source discovery and changing generated frames | Chromium test and synthetic media screenshot | PASS |
| Sampled JPEG and microphone PCM | Consented authorized binary input and acknowledgement. Audio includes non-silent samples, JPEG payloads change and remain bounded. | Chromium fixture, actual FastAPI gateway and protocol stats | PASS |
| Pause, mute, camera disable and interruption | No new media of the affected kind, camera and microphone track termination | Browser counters, track state and control tests | PASS |
| Audio playback | Known 440 Hz fixture matches expected PCM samples. Browser reports playback, invalid format is rejected and queues stop on cancellation. | Chromium incoming wire comparison plus media unit regression | PASS |
| Authentication tickets | Missing, expired, replayed, foreign and wrong-origin tickets rejected | Actual WebSocket integration and real Keycloak tests | PASS |
| Rate limits, stale/duplicate messages and oversized packets | Drop and report excessive, duplicate or stale media. Close oversized frames and clean lifecycle state. | Actual WebSocket server, bounded token and queue tests | PASS |
| Network interruption and backend restart | Fresh tickets, recoverable persisted session, closed tracks and bounded retries | Chromium offline/socket interruption, Uvicorn restart, shared client tests | PASS |
| Slow network and playback cancellation | Streaming continues with bounded acknowledgement windows under latency/bandwidth throttling. The explicit stop control cancels playback. | Chromium CDP network emulation and actual browser playback control | PASS |
| Chromium and WebKit navigation | Authenticated owner can select the registered device and must consent before starting capture. WebKit reports secure context and media APIs. | Real-service Chromium and Playwright WebKit authentication and preparation | PASS (WebKit navigation and preparation) |
| Expired JWT and disabled account | Expiration closes the socket. Disabling the application account terminates the active session and rejects further authorized requests. | Real WebSocket with short-lived signed test JWT and disposable database profile | PASS |
| Native application contracts | Permission-dependent source enablement, PCM conversion, pause/resume, background/suspend, reconnect, playback and secure session handling | Mobile unit tests, TypeScript, Expo Doctor and exported bundles | PASS (automated layer) |
| iOS simulator and Android emulator | Run the native development client | Command Line Tools are selected. `simctl`, `devicectl`, Android SDK `adb` and `emulator` are unavailable. | BLOCKED |
| Physical iPhone and Android media | Real cameras, microphone, audio routing, device interruptions and OS permission prompts | Requires an authorized installed development build | BLOCKED |
| Physical desktop camera and microphone | Real device capture | Controlled Chromium fake devices used to avoid accessing personal media. | NOT VERIFIED |

## Commands and test coverage

The following commands were executed against the final code. The test totals count reported test cases and exclude separate build/tooling checks and browser scenarios.

| Command | Result |
| --- | --- |
| `uv run --directory backend --locked pytest` | Exit 0, 77 passed |
| `uv lock --directory backend --offline` and `uv sync --directory backend --locked --offline --python 3.12` | Exit 0, Uvicorn constraint aligned, resolved dependency versions preserved |
| `uv run --directory backend --locked ruff check .` and `ruff format --check .` | Exit 0 |
| `scripts/test-database.sh` | Exit 0, 8 passed, migrations through `0004`, downgrade/re-upgrade and persistence across restart |
| `npm test` | Exit 0, 10 passed |
| `npm run test --workspace @fixora/web` | Exit 0, 18 passed |
| `npm run lint --workspace @fixora/web` | Exit 0 |
| `npm run typecheck --workspace @fixora/web` | Exit 0 |
| `npm run test --workspace @fixora/mobile` | Exit 0, 24 passed |
| `npm run typecheck --workspace @fixora/mobile` | Exit 0 |
| `npm run doctor --workspace @fixora/mobile` | Exit 0, 20/20 checks |
| `npm run bundle:check --workspace @fixora/mobile` | Exit 0, iOS and Android JavaScript exports |
| `npx expo config --type introspect --json` | Exit 0, iOS usage strings and Android camera/recording permissions, legacy storage permissions removed |
| `npx playwright install webkit` | Exit 0, Playwright WebKit downloaded |
| `FIXORA_LIVE_QA_SOAK_SECONDS=310 FIXORA_QA_WEBKIT=true scripts/test-authentication.sh` | Exit 0, final corrected 310-second Chromium streaming soak, real authentication and WebKit preparation |
| `FIXORA_QA_NETWORK=true FIXORA_QA_WEBKIT=true scripts/test-authentication.sh` | Exit 0, throttled network, playback cancellation and full real-service regression |

Automated test-case subtotal is **137 executed, 137 passed, 0 failed, 0 skipped** in the final test suites (77 + 8 + 10 + 18 + 24). Browser and streaming outcomes are recorded independently, including failed reproductions followed by targeted remediation. Native hardware and simulator scenarios are blocked and excluded from the executed test count.

### Extended browser run

From the repository root, with Playwright Chromium and WebKit installed:

```sh
FIXORA_LIVE_QA_SOAK_SECONDS=310 \
FIXORA_QA_WEBKIT=true \
FIXORA_QA_ARTIFACT_DIR="$PWD/test-results/step6-verification" \
scripts/test-authentication.sh
```

On the verification Mac, `FIXORA_PLAYWRIGHT_EXECUTABLE` points to the locally installed full Google Chrome executable. Browser observation logs retain only counts, bounded non-sensitive fixture-derived measurements, and error categories. The screenshots depict synthetic media and registered test devices. Generated output resides under ignored `test-results/step6-verification/`.

The corrected extended run exited successfully with registration, owner-scoped device management, camera and microphone permission denial and approval, activity indicators, actual image/audio acknowledgements, exact test-tone waveform comparison, pause/resume, disconnect and fresh-ticket recovery, token expiry, clean termination, navigation-away cleanup, cancellation and persisted histories. The WebKit authentication and live preparation check passed. No JavaScript page errors or failed browser requests were observed in the final run. Full WebKit media capture remains unverified.

The additional fresh-service network check used `FIXORA_QA_NETWORK=true FIXORA_QA_WEBKIT=true scripts/test-authentication.sh`. It exercised five seconds of Chromium throttling at 150 ms configured latency, 65,536 bytes/s uplink and 131,072 bytes/s downlink and received 246 audio acknowledgements and four image acknowledgements during that interval. The test also stopped active test-tone playback and verified the UI returned to `Audio off`. The short run reported 640 × 480 JPEG headers and actual compressed payload sizes of 5,684–7,813 bytes. The original browser authorization, device passport and WebKit navigation flows passed again.

## Measured streaming and resource results

The first 310-second run measured 202 acknowledged images and 15,389 acknowledged audio chunks during the soak. Across its full first live session the gateway received 318 images and dropped 108 of them. The receiver windows and source-track counts remained bounded. This identified the timing-jitter defect corrected above.

The repeat run with the corrected gateway measured the following results using Chromium's changing generated camera and non-silent generated microphone fixtures on the same Mac.

| Metric | Observed value |
| --- | ---: |
| Sustained streaming interval | 310.015 s |
| Acknowledged camera frames during soak | 298 (0.961/s) |
| Acknowledged microphone chunks during soak | 14,938 (48.18/s) |
| Audio payload format | 640 bytes/chunk, 20 ms, PCM16 little-endian mono at 16 kHz |
| Total accepted image frames, full first live session | 306 of 309 sent |
| Total accepted audio chunks, full first live session | 15,303 of 15,304 sent |
| Non-silent accepted audio chunks | 11,561 |
| Camera frame hash changes | At least 8 distinct acknowledged fixture frames |
| Gateway drops | 3 images, 0 audio chunks |
| Test audio waveform | 20 matching received chunks, no invalid fixture chunks |
| First acknowledged media after start | 1,133 ms |
| Average connection-ready delay | 23.3 ms across 3 connections |
| Simulated offline-to-active recovery | 1,974 ms, including a deliberate quiet interval |
| Mean acknowledgement delay | 5.25 ms |
| Maximum observed acknowledgement delay | 3,291.9 ms |
| Peak unacknowledged media | 8 audio, 1 image |
| Peak server input queue occupancy | 1 of 9 slots |
| Peak browser WebSocket buffered bytes | 8,864 |
| Gateway throughput across streaming connections | 13,966–39,352 bytes/s |
| Maximum concurrent live tracks and sockets | 1 camera, 1 microphone, 1 open socket |
| Resources on ending | 0 live tracks, 0 open sockets |
| Browser JS heap at soak start/end | 16.62 MB / 8.08 MB |

The in-process authorization expired during the long test and a third connection was authorized with a fresh ticket. Capture remained off until the browser test explicitly re-enabled it. The observed image drop proportion fell from 108/318 (34.0%) to 3/309 (0.97%); the sustained image acknowledgement rate increased from 0.652 to 0.961 frames/s. The one audio acknowledgement outstanding at closure was not reported as a gateway drop. An intentionally malformed packet in the separate public-client protocol test produced one expected protocol error.

The process samples showed backend RSS between 37,424 and 48,048 KiB during streaming with CPU samples from 0.7% to 7.6%. The Next.js process reported 4,608–42,128 KiB RSS after startup. Keycloak sampled 518.6–532.9 MiB and PostgreSQL 71.59–72.89 MiB after initial provisioning. These point-in-time observations capture RSS, container memory and CPU percentages. Client heap samples fluctuated with garbage collection and showed no sustained increase over this interval. Physical-device and multi-client load behavior remains unverified.

## Security observations and remaining limitations

- The runtime tests exercised owner isolation, origin and CSRF checks, single-use ticket enforcement, token expiry, app-account disablement, malformed payload handling and WebSocket maximum message sizes. Media observation avoids retaining payloads, and fixture output uses typed PCM with an explicit test source.
- A pattern scan of the changed source, dependency metadata and documentation and three final sanitized validation logs found no matching private keys, bearer JWTs or common API credential formats. Test output and synthetic screenshots are ignored by Git.
- npm audit identifies three existing moderate advisories in Expo, `@expo/fingerprint` and `minimatch`, with zero high or critical advisories. npm proposes a semver-major downgrade to Expo 52.0.49, incompatible with the locked SDK 58 native media setup. These advisories remain outstanding.
- Single-process connection and ticket management, production proxy/TLS deployment, multi-client load, physical browser devices, WebKit media streaming and native hardware verification remain open. No AI provider is connected in Step 6.

## Physical-device verification

Install Xcode for the iOS simulator or a development build on a provisioned iPhone. Install the Android SDK and emulator or connect an authorized phone with USB debugging enabled. See [mobile setup](AUTHENTICATION.md#android-and-ios-development-builds) and [live streaming](LIVE_MEDIA_STREAMING.md#local-development). Run the installed development client on the trusted local network. Verify OS permission allow/deny, front and rear camera preview, non-silent microphone input, test audio output, disconnect and recovery, background/foreground handling, termination and actual native track release. Hardware results remain pending until performed on each platform.

## Git information

Recommended commit message: `fix(live): harden media transport and expand Step 6 verification`

Recommended pull request title: `Fixora Live — Step 6 verification and streaming reliability fixes`

The PR description should summarize the reproduced port-allocation, oversized-frame lifecycle, sampling-jitter and PCM-validation defects, the regression additions, fresh-service tests and measured streaming, and explicitly identify pending physical mobile validation.
