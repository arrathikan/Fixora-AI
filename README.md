# Fixora AI

Fixora AI is a planned real-time repair copilot and device health platform. It will use a camera, two-way voice and manufacturer guidance to help people troubleshoot supported devices, observe visible actions and record the outcome in a digital device passport.

## Problem and proposed solution

Manuals are difficult to search while handling a device, and similar-looking models can require different actions. Generic troubleshooting advice can skip safety checks or suggest a procedure the user cannot verify. Fixora AI will identify the supported model, retrieve the relevant manual revision, guide one approved step at a time and use fresh evidence to decide whether to advance, ask for another view or refer the user to a qualified professional.

The project aims to make low-risk troubleshooting easier for device owners, give technicians a clearer record of symptoms and attempted steps, and build a foundation for maintenance history and future diagnostics. Its distinguishing features are model-specific source citations, visual guidance on the live view, explicit evidence requirements for each step and a durable record of what was observed and reported.

## Ecosystem

| Module | Intended capability | Delivery |
| --- | --- | --- |
| Fixora Live | Real-time camera and two-way voice guidance | Media transport and optional Step 7 checked Gemini Live conversation through OpenRouter |
| Fixora Vision | Component highlighting and visual explanations | Planned MVP for 2D overlays. AR later |
| Fixora Diagnose | Multimodal symptom triage and fault diagnosis | Planned MVP for supported workflow selection. Broader diagnosis later |
| Fixora Verify | Evidence-based repair step verification | Planned MVP for observable steps |
| Fixora Sense | Visual, acoustic and sensor-based fault fingerprints | Experimental research planned |
| Fixora Twin | Interactive 3D device representation | Planned later |
| Fixora Simulate | Virtual repair practice | Planned later |
| Fixora Graph | Knowledge graph and evidence-based root cause analysis | Experimental research planned |
| Fixora Passport | Device history, session summaries and maintenance records | Device registration, owner-reported history and live session metadata. Guided repair summaries planned |
| Fixora Protect | IoT monitoring and predictive maintenance | Planned later. Predictive models are experimental |
| Fixora Connect | Technician directory and marketplace | Planned later. MVP provides referral guidance |
| Fixora Parts | Compatible spare parts recommendations | Planned later |
| Fixora Decide | Repair versus replacement support | Planned later |
| Fixora Local | English, Tamil and Sinhala support | Planned MVP in English. Reviewed Tamil and Sinhala support later |
| Fixora Learn | Improve models and workflows using verified repair outcomes | Experimental research planned with separate consent |

## Product architecture

```mermaid
flowchart LR
    owner["Device owner"] --> web["Web client"]
    web <-->|"HTTPS and WebSocket"| api["FastAPI application"]
    api <--> ai["Retrieval, AI adapters and step validation"]
    ai --> provider["Approved AI and speech providers"]
    api <--> records[("PostgreSQL")]
    api <--> objects[("Private object storage")]
```

The planned FastAPI application will own authorization, consent and repair progress. AI components propose observations and actions within an approved procedure. Application policy validates any guidance before it reaches the user. PostgreSQL owns durable state. The pilot uses a bounded WebSocket media path and starts with a single backend application. See the [architecture](docs/ARCHITECTURE.md) for the workflow and security boundaries.

| Area | Initial selection | Options for later stages |
| --- | --- | --- |
| Clients | Next.js, React, TypeScript, Tailwind CSS, React Native and Expo | Native media and AR |
| Backend | Python, FastAPI, Pydantic, SQLAlchemy and Alembic | Independently scaled workers where measurements justify them |
| AI | Multimodal and speech adapters, curated RAG, typed orchestration | Gemini Live candidate for multimodal analysis. LangGraph, LangChain and MCP as needed. PyTorch, Scikit-learn, XGBoost, YOLO, OpenCV, SAM, SigLIP and Librosa for evaluation |
| Data | PostgreSQL 17 with pgvector and PostGIS | Vector search and geospatial workloads. Neo4j, Redis and object storage where appropriate |
| Realtime and visualization | WebSocket and 2D overlays | WebRTC, MQTT, RabbitMQ, Three.js, Blender, ARKit, ARCore, object tracking and temporal action recognition |
| Identity and operations | Keycloak OIDC, Docker Compose and GitHub Actions | Hosted identity deployment, AWS, MLflow, DVC, Langfuse, Prometheus and Grafana |

The [technology plan](docs/TECH_STACK.md) defines which dependencies to introduce at each stage and how to evaluate alternatives.

## Repository structure

```text
apps/
  web/  mobile/
backend/
  alembic/
  app/
    api/  auth/  core/  db/  models/  schemas/  repositories/  services/
  integration_tests/  tests/
ai/
  agents/  vision/  audio/  multimodal/  rag/  knowledge_graph/
  verification/  training/  evaluation/
simulation/  iot/  datasets/
infrastructure/
  postgres/  keycloak/
scripts/  docs/
packages/
  shared/
.github/
  workflows/
.editorconfig  .env.example  .gitignore  compose.yaml
CONTRIBUTING.md  README.md  SECURITY.md
```

## Roadmap and current status

**Step 6 adds Fixora Live media transport.** Authenticated owners can select registered devices and use consented camera and microphone streams, session controls, test audio and stored session metadata. Step 5 device passports and the underlying authentication and database infrastructure remain in use. Physical Android and iOS validation is pending.

**Step 7 adds optional multimodal AI conversation through OpenRouter.** See the [configuration and validation guide](docs/MULTIMODAL_AI.md) for model access, local setup, safety restrictions and provider data handling. The [20-stage roadmap](docs/ROADMAP.md) follows with manual retrieval and verified guidance. Optional research and ecosystem features follow separate development tracks. Public release depends on the MVP safety, privacy, reliability and evaluation gates.

- [Project vision](docs/PROJECT_VISION.md)
- [Software requirements specification](docs/SRS.md)
- [MVP scope and release criteria](docs/MVP_SCOPE.md)
- [Authentication and authorization](docs/AUTHENTICATION.md)
- [Device registration and digital passport](docs/DEVICE_PASSPORT.md)
- [Live media streaming](docs/LIVE_MEDIA_STREAMING.md)
- [Step 6 comprehensive verification](docs/STEP_6_VERIFICATION.md)
- [Multimodal AI integration](docs/MULTIMODAL_AI.md)
- [Media protocol](docs/MEDIA_PROTOCOL.md)
- [API reference](docs/API.md)
- [Database infrastructure](docs/DATABASE.md)
- [Safety and privacy policy](docs/SAFETY_AND_PRIVACY.md)
- [AI evaluation plan](docs/AI_EVALUATION.md)
- [Contribution guide](CONTRIBUTING.md)
- [Security reporting](SECURITY.md)

## Local development on macOS

Install Git, [Node.js 24 LTS](https://nodejs.org/en/download) (24.3 or newer), and [uv](https://docs.astral.sh/uv/getting-started/installation/). With `nvm`, run `nvm install` and `nvm use` at the repository root. uv selects Python 3.12 and can download it during setup.

### Install

From the repository root, install the locked dependencies.

```sh
uv sync --directory backend --locked --python 3.12
npm ci
```

### Start PostgreSQL and Keycloak

Start Docker Desktop and check that ports 5435, 8082 and 8025 are free. On a fresh checkout, generate local credentials, start PostgreSQL, Keycloak and optional local mail testing, and apply the migrations.

```sh
scripts/configure-auth.sh
docker compose --profile auth --profile auth-mail up --build --wait keycloak mailpit
uv run --directory backend --locked alembic upgrade head
```

If auth credentials already exist, use the [authentication guide](docs/AUTHENTICATION.md) to align them. Use the [database guide](docs/DATABASE.md) for port changes, extension verification, backups and safe shutdown.

### Run

Run each command from the repository root in its own terminal.

| App | Command | Default |
| --- | --- | --- |
| FastAPI | `uv run --directory backend --locked python -m app` | http://127.0.0.1:8000 |
| Next.js | `npm run dev --workspace @fixora/web` | http://localhost:3000 |
| Expo | `npm run start --workspace @fixora/mobile -- --dev-client --lan` | Metro on port 8081 |

Open [Fixora web](http://localhost:3000) and register or sign in. Verification and recovery emails are captured by [Mailpit](http://localhost:8025). Open **My Devices** to register a device and view its passport. Keycloak's administration page is local at [localhost:8082](http://localhost:8082/admin/). The public API exposes `GET /health`, `GET /api/v1/health`, `GET /api/v1/ready`, and `GET /api/v1/version`. Readiness checks PostgreSQL. Protected endpoints provide profile, authentication status, administrator access verification, and owner-scoped device and passport operations. Inspect [Swagger UI](http://127.0.0.1:8000/docs) locally. Restart development servers or rebuild exports after changing client configuration.

| Location | Variable | Purpose |
| --- | --- | --- |
| Backend | `FIXORA_APP_NAME`, `FIXORA_APP_VERSION`, `FIXORA_ENV` | Application identity and development, test, or production environment |
| Backend | `FIXORA_HOST`, `FIXORA_PORT`, `FIXORA_LOG_LEVEL` | Bind address, port, and structured application log threshold |
| Backend | `FIXORA_CORS_ORIGINS` | JSON array of exact browser origins, including any non-default port |
| Backend and web server | `FIXORA_OIDC_ISSUER` | Canonical Keycloak issuer |
| Web server | `FIXORA_WEB_ORIGIN`, `FIXORA_WEB_CLIENT_SECRET`, `FIXORA_API_BASE_URL` | OIDC callback origin, server-only client credential, and backend URL |
| Web | `NEXT_PUBLIC_API_BASE_URL` | HTTP(S) backend origin without a path |
| Web server | `FIXORA_WEB_LIVE_API_ORIGIN`, `FIXORA_WEB_LIVE_SAMPLE_INTERVAL_MS` | Browser-reachable media origin and JPEG sampling interval (1000–10000 ms) |
| Mobile | `EXPO_PUBLIC_API_BASE_URL` | HTTP(S) backend origin reachable from the emulator or device |
| Mobile | `EXPO_PUBLIC_OIDC_ISSUER` | Canonical Keycloak issuer reachable from the device |

Client URL variables are public and must never contain credentials. The native client connects directly and the web server forwards authenticated profile operations to FastAPI. For a different web port, update the web origin in the realm and both web/Compose configuration, plus `FIXORA_CORS_ORIGINS`. See the [authentication environment reference](docs/AUTHENTICATION.md#environment-configuration).

### Test on an iPhone or Android phone

Follow the [Android and iOS development-build instructions](docs/AUTHENTICATION.md#android-and-ios-development-builds) to expose the restricted identity proxy on a trusted LAN, align the canonical issuer, and install the native app with the `fixora-ai` callback scheme. Physical device validation remains pending.

### Checks

```sh
uv run --directory backend --locked pytest
uv run --directory backend --locked ruff check .
uv run --directory backend --locked ruff format --check .
npm test
npm run test --workspace @fixora/web
npm run test --workspace @fixora/mobile
npm run lint --workspace @fixora/web
npm run typecheck --workspace @fixora/web
npm run build --workspace @fixora/web
npm run typecheck --workspace @fixora/mobile
npm run doctor --workspace @fixora/mobile
npm run bundle:check --workspace @fixora/mobile
scripts/test-database.sh
npx playwright install chromium
scripts/test-authentication.sh
```

The [CI workflow](.github/workflows/application-checks.yml) uses the npm and uv lockfiles and disposable PostgreSQL and Keycloak services. Expo's bundle check exports JavaScript for Android and iOS. A native development build is tested separately on each physical platform.
