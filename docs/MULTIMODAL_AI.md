# Fixora Live multimodal AI

Step 7 adds optional server-mediated real-time Gemini Live conversation through OpenRouter to the existing authenticated media transport. The assistant collects symptoms, asks observation questions and can identify a small set of visible external components. Verified repair procedures, diagnosis, actionable instructions and visual overlays are subsequent stages.

## Local setup

The default installation keeps external AI disabled. In the repository's ignored `backend/.env`, configure the following values with an OpenRouter key from a workspace with access to the realtime alpha endpoint. Never put the key in a web or Expo environment file.

```dotenv
OPENROUTER_API_KEY=<your-server-only-key>
FIXORA_GEMINI_LIVE_ENABLED=true
FIXORA_GEMINI_LIVE_MODEL=google/gemini-live-duplex-1
```

Apply migrations and restart the backend using the normal [local development instructions](../README.md#local-development-on-macos). A missing key, an unavailable alpha model, authentication failure or an exhausted provider quota produces an explicit AI status and leaves a separate transport-only session option available. The application does not automatically purchase credits or enable paid services.

The backend uses the existing locked Python `websockets` 16.1.1 library to connect to OpenRouter's OpenAI-compatible realtime alpha protocol over TLS. This is the provider integration selected for Fixora. The model is configurable through the backend settings and constrained to the currently supported duplex model so an incompatible model cannot silently omit needed capabilities.

## Media and architecture

```mermaid
flowchart LR
  Client[Web or Expo client] -->|Keycloak access token| API[FastAPI live API]
  API -->|Owner-scoped metadata| DB[(PostgreSQL)]
  API -->|Single-use ticket| Client
  Client <-->|PCM, JPEG, control events| Gateway[Authorized media gateway]
  Gateway -->|Consent and bounded media| Provider[OpenRouter realtime adapter]
  Provider <-->|TLS websocket| Router[OpenRouter]
  Router <-->|Multimodal conversation| Gemini[Google Gemini Live Duplex]
  Provider -->|Correlated complete transcript and audio| Policy[Speech policy]
  Policy -->|Approved audio and transcript| Gateway
```

- Input remains mono signed 16-bit little-endian PCM, 16 kHz, in 20–100 ms chunks, and JPEG frames up to 640 × 480 at one frame per second. Existing bounded queues, ownership checks and capture controls continue to apply. Clients can reduce the sampling rate with `FIXORA_WEB_LIVE_SAMPLE_INTERVAL_MS` (web) or `EXPO_PUBLIC_LIVE_SAMPLE_INTERVAL_MS` (mobile), between 1,000 and 10,000 ms. The gateway retains the one-frame-per-second maximum.
- AI output is mono signed 16-bit little-endian PCM at 24 kHz. The two audio formats have distinct version-one [media packet kinds](MEDIA_PROTOCOL.md).
- The gateway injects minimal registered-device context and language selection into the initial versioned `fixora-live-v1` instructions. User-provided attributes and visual or spoken instructions are untrusted. Up to five recent owner-reported history entries contribute their kind and date. Nicknames, private documents, free-form report text and raw passport notes are excluded to minimize personal data. No provider tools are enabled.
- An authorized connection has a finite session budget. Pause, disconnect, or end closes the provider and discards buffered media. Resume establishes a fresh provider session and explicitly reports context reset. The duplex model does not offer resumable conversation state across connections, so follow-up context is maintained within an active provider connection.
- Provider input captions are unverified speech transcriptions. Output audio is bounded and held until a complete response and correlated final transcript arrive. Only reviewed, exact non-procedural phrases are eligible for release. An unapproved or incomplete response is withheld. This adds turn-level latency and limits free-form conversation. It does not independently verify the truth of observations or the provider transcript's fidelity to audio.
- Provider speech-start and response-cancellation events cancel buffered output and trigger client playback interruption. The capture and playback limits apply independently.

## Provider capabilities and limitations

OpenRouter's realtime endpoint is an alpha service. The model listing and workspace access can change, and availability depends on the account, provider region and routing. The general Gemini Live endpoints exposed by OpenRouter do not provide the same combination of user and assistant transcriptions as the selected duplex model. English is the duplex model's optimized language. Fixora exposes English, Tamil and Sinhala preferences, with the approved phrase sets for each. Tamil and Sinhala understanding, transcription and spoken output require real-provider validation.

Reference material: [OpenRouter realtime guide](https://openrouter.ai/docs/guides/overview/multimodal/realtime), [Gemini Live Duplex model listing](https://openrouter.ai/google/gemini-live-duplex-1), [Google duplex model documentation](https://aistudio.google.com/docs/live-api/duplex), [Google available regions](https://aistudio.google.com/docs/available-regions).

The optional `FIXORA_GEMINI_LIVE_VOICE` setting is sent to OpenRouter for provider-supported voices. A session uses one language preference, with a fresh session required to change it.

## Usage controls

The backend configuration includes an AI duration cap (`FIXORA_GEMINI_LIVE_MAX_SECONDS`), per-owner daily reserved duration (`FIXORA_GEMINI_LIVE_DAILY_SECONDS`), concurrent provider connections (`FIXORA_GEMINI_LIVE_MAX_CONNECTIONS`), provider connections per session (`FIXORA_GEMINI_LIVE_MAX_PROVIDER_CONNECTIONS`), connection timeout (`FIXORA_GEMINI_LIVE_CONNECT_TIMEOUT_SECONDS`) response timeout (`FIXORA_GEMINI_LIVE_RESPONSE_TIMEOUT_SECONDS`), and provider-reported total token cap (`FIXORA_GEMINI_LIVE_MAX_TOTAL_TOKENS`). A duration reservation is conservatively charged to the owner on session creation, including early termination. Provider token usage is stored separately from media in the session metadata. The application estimates a conservative cost using configured audio-plus-video duration and text token rates (`FIXORA_GEMINI_LIVE_VIDEO_USD_PER_MINUTE`, `FIXORA_GEMINI_LIVE_TEXT_INPUT_USD_PER_MILLION`, `FIXORA_GEMINI_LIVE_TEXT_OUTPUT_USD_PER_MILLION`) and terminates provider usage when the configured `FIXORA_GEMINI_LIVE_MAX_ESTIMATED_SESSION_USD` is reached. Neither local caps nor any calculated estimate guarantees the provider invoice or replaces a workspace API-key spending limit.

OpenRouter lists the model with session-duration audio pricing, audio-plus-video pricing and separate text token pricing. Refer to the [current model listing](https://openrouter.ai/google/gemini-live-duplex-1) and the workspace limits before enabling the integration. Pricing and availability may change.

## Consent and retention

AI processing requires a separate session opt-in in addition to camera or microphone consent. The interface identifies OpenRouter and Google before the session begins. Fixora does not persist raw media, full prompts, or transcripts. It stores owner-scoped session lifecycle and consent metadata, selected provider/model and numeric usage information. Media and transcripts can be processed externally under OpenRouter's and Google's respective terms, including routing and provider-tier differences. This integration carries no contractual zero-retention assurance and is appropriate for synthetic testing until an eligible deployment configuration satisfies the project's [pilot privacy requirements](SAFETY_AND_PRIVACY.md). Avoid real private material in development tests.

Provider terms: [OpenRouter privacy policy](https://openrouter.ai/privacy), [OpenRouter provider information](https://openrouter.ai/provider/google-ai-studio), [Google API terms](https://aistudio.google.com/docs/terms).

## Validation

Run the usual shared, backend, web and mobile test suites. `scripts/test-authentication.sh` includes the Chromium AI integration fixture enabled by default, using synthetic media and a controlled provider responder with valid protocol events. It tests the real authenticated gateway, consent, transcripts, output PCM framing, pause and resume, and metadata. Set `FIXORA_AI_E2E=false` to run the transport-only suite. The controlled provider audio is a generated tone and is evidence of the transport contract. Real model speech and multilingual understanding require a live-provider test. On macOS, `backend/.venv/bin/python scripts/test-openrouter-live.py` runs a brief real-provider smoke test using an offline synthetic utterance and a generated screen image. It requires both the configured backend API key and the enabled feature flag and may incur a small provider session charge. It prints only fixed status codes and numeric media/usage counters. Physical Android and iOS media behavior requires testing on actual hardware.

### Local validation results

| Check | Result |
| --- | --- |
| Backend Python tests | 89 passed, including a real localhost Uvicorn WebSocket with a controlled provider and stubbed database services |
| Backend lint, formatting and normal localhost health | Passed |
| Shared JavaScript tests | 13 passed |
| Web tests, TypeScript and ESLint | 22 passed, typecheck and lint passed |
| Web production build | Passed with webpack. Turbopack worker port binding was blocked by the local sandbox. |
| Mobile tests and TypeScript | 29 passed, typecheck passed |
| Expo Android and iOS bundles | Passed |
| Expo Doctor | 18 of 20 checks passed. Two remote Expo/React Native Directory checks were blocked by network access. |
| Alembic revision graph | `0005` is the single head, and upgrade and downgrade SQL generation passed |
| PostgreSQL, Keycloak and authenticated browser fixture | Pending Docker Desktop availability |
| Real OpenRouter synthetic speech and image smoke test | Pending configured backend key and feature flag. Synthetic media generation verified locally. |
| Real-English/Tamil/Sinhala conversation quality, physical iOS and Android audio/camera | Pending |

The controlled provider tests establish the integrated application protocol and response gating. The alpha provider's real audio, transcript quality, workspace access, availability and billing behavior remain to be validated.
