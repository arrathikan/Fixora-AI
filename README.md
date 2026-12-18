# Fixora AI

Fixora AI is a planned real-time repair copilot and device health platform. It will use a camera, two-way voice and manufacturer guidance to help people troubleshoot supported devices, observe visible actions and record the outcome in a digital device passport.

## Problem and proposed solution

Manuals are difficult to search while handling a device, and similar-looking models can require different actions. Generic troubleshooting advice can skip safety checks or suggest a procedure the user cannot verify. Fixora AI will identify the supported model, retrieve the relevant manual revision, guide one approved step at a time and use fresh evidence to decide whether to advance, ask for another view or refer the user to a qualified professional.

The project aims to make low-risk troubleshooting easier for device owners, give technicians a clearer record of symptoms and attempted steps, and build a foundation for maintenance history and future diagnostics. Its distinguishing features are model-specific source citations, visual guidance on the live view, explicit evidence requirements for each step and a durable record of what was observed and reported.

## Ecosystem

| Module | Intended capability | Delivery |
| --- | --- | --- |
| Fixora Live | Real-time camera and two-way voice guidance | Planned MVP |
| Fixora Vision | Component highlighting and visual explanations | Planned MVP for 2D overlays. AR later |
| Fixora Diagnose | Multimodal symptom triage and fault diagnosis | Planned MVP for supported workflow selection. Broader diagnosis later |
| Fixora Verify | Evidence-based repair step verification | Planned MVP for observable steps |
| Fixora Sense | Visual, acoustic and sensor-based fault fingerprints | Experimental research planned |
| Fixora Twin | Interactive 3D device representation | Planned later |
| Fixora Simulate | Virtual repair practice | Planned later |
| Fixora Graph | Knowledge graph and evidence-based root cause analysis | Experimental research planned |
| Fixora Passport | Device history, session summaries and maintenance records | Planned MVP for device and session records |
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
| Operations | Docker, Docker Compose and GitHub Actions as development progresses | Keycloak or managed OIDC, AWS, MLflow, DVC, Langfuse, Prometheus and Grafana |

The [technology plan](docs/TECH_STACK.md) defines which dependencies to introduce at each stage and how to evaluate alternatives.

## Repository structure

```text
apps/
  web/  mobile/
backend/
  alembic/
  app/
    api/  core/  db/  models/  schemas/  repositories/  services/
  integration_tests/  tests/
ai/
  agents/  vision/  audio/  multimodal/  rag/  knowledge_graph/
  verification/  training/  evaluation/
simulation/  iot/  datasets/
infrastructure/
  postgres/
scripts/  docs/
packages/
  shared/
.github/
  workflows/
.editorconfig  .env.example  .gitignore  compose.yaml
CONTRIBUTING.md  README.md  SECURITY.md
```

## Roadmap and current status

**Step 3 adds database infrastructure.** Docker Compose provides PostgreSQL 17 with pgvector and PostGIS, separate database roles, pooled async FastAPI sessions, and Alembic. The Next.js and Expo previews use the application liveness check. Accounts, devices, repair workflows, live media, and AI are planned.

The [20-stage roadmap](docs/ROADMAP.md) continues with identity and authorization. It then adds the device passport, live media, manual retrieval and verified guidance. Optional research and ecosystem features follow separate development tracks. Public release depends on the MVP safety, privacy, reliability and evaluation gates.

- [Project vision](docs/PROJECT_VISION.md)
- [Software requirements specification](docs/SRS.md)
- [MVP scope and release criteria](docs/MVP_SCOPE.md)
- [Safety and privacy policy](docs/SAFETY_AND_PRIVACY.md)
- [AI evaluation plan](docs/AI_EVALUATION.md)
- [Contribution guide](CONTRIBUTING.md)
- [Security reporting](SECURITY.md)

## Local development on macOS

Install Git, [Node.js 24 LTS](https://nodejs.org/en/download) (24.3 or newer), and [uv](https://docs.astral.sh/uv/getting-started/installation/). With `nvm`, run `nvm install` and `nvm use` at the repository root. uv selects Python 3.12 and can download it during setup.

### Install

From the repository root, copy the app-specific templates. Existing local configuration is kept.

```sh
cp -n backend/.env.example backend/.env
cp -n apps/web/.env.example apps/web/.env.local
cp -n apps/mobile/.env.example apps/mobile/.env.local
uv sync --directory backend --locked --python 3.12
npm ci
```

### Start PostgreSQL

Start Docker Desktop and check that port 5435 is free. On a fresh checkout, generate the local credentials, start PostgreSQL, and apply the baseline.

```sh
scripts/configure-database.sh
docker compose up --build --wait postgres
uv run --directory backend --locked alembic upgrade head
```

Use the [database guide](docs/DATABASE.md) for existing env files, port changes, extension verification, backups, and safe shutdown. Run `scripts/test-database.sh` for the disposable PostgreSQL integration suite.

### Run

Run each command from the repository root in its own terminal.

| App | Command | Default |
| --- | --- | --- |
| FastAPI | `uv run --directory backend --locked python -m app` | http://127.0.0.1:8000 |
| Next.js | `npm run dev --workspace @fixora/web` | http://localhost:3000 |
| Expo | `npm run start --workspace @fixora/mobile -- --lan` | Metro on port 8081 |

The API exposes `GET /health`, `GET /api/v1/health`, `GET /api/v1/ready`, and `GET /api/v1/version`. Readiness checks PostgreSQL. The two health routes report application liveness. Inspect [Swagger UI](http://127.0.0.1:8000/docs) locally and open either client's **Settings** to check the live backend. Production web builds embed the public API URL at build time. Restart a development server or rebuild an export after changing its client environment.

| Location | Variable | Purpose |
| --- | --- | --- |
| Backend | `FIXORA_APP_NAME`, `FIXORA_APP_VERSION`, `FIXORA_ENV` | Application identity and development, test, or production environment |
| Backend | `FIXORA_HOST`, `FIXORA_PORT`, `FIXORA_LOG_LEVEL` | Bind address, port, and structured application log threshold |
| Backend | `FIXORA_CORS_ORIGINS` | JSON array of exact browser origins, including any non-default port |
| Web | `NEXT_PUBLIC_API_BASE_URL` | HTTP(S) backend origin without a path |
| Mobile | `EXPO_PUBLIC_API_BASE_URL` | HTTP(S) backend origin reachable from the emulator or device |

The client URL variables are public and must never contain credentials. The backend accepts configured browser origins for read-only requests. The native client connects directly. For a different backend port, change `FIXORA_PORT` and both client URLs. For a different web port, pass `-- --port 3100` to the web command and add the exact web origin to `FIXORA_CORS_ORIGINS`. For a different Metro port, pass `--lan --port 8082` to the Expo command. Leave existing listeners running.

### Test on an iPhone or Android phone

1. Put the phone and Mac on the same trusted Wi-Fi network. Find the Mac's LAN IPv4 address in **System Settings → Wi-Fi → Details → TCP/IP**, or run `ipconfig getifaddr en0` if Wi-Fi uses that interface.
2. Set `FIXORA_HOST=0.0.0.0` in `backend/.env` for the LAN test. Set `EXPO_PUBLIC_API_BASE_URL` in `apps/mobile/.env.local` to `http://<mac-lan-ip>:8000` (adjust the port if necessary). A phone's loopback address refers to the phone.
3. Start or restart FastAPI and open `http://<mac-lan-ip>:8000/api/v1/health` from the phone's browser to verify reachability. Allow local-network access for Expo Go if prompted.
4. Start Expo in LAN mode and open its QR code with a matching Expo Go SDK. On iPhone, sign the CLI and Expo Go into the same Expo account if prompted. Open **Profile → Settings** and choose **Check again** to verify the app connection. If it cannot connect, check that the Mac firewall permits the local connection and that the Wi-Fi network allows traffic between devices. [Expo device setup](https://docs.expo.dev/get-started/start-developing/)
5. Restore `FIXORA_HOST=127.0.0.1` after the LAN test if you want the backend available only on the Mac. Use HTTPS for deployed environments.

### Checks

```sh
uv run --directory backend --locked pytest
uv run --directory backend --locked ruff check .
uv run --directory backend --locked ruff format --check .
npm test
npm run lint --workspace @fixora/web
npm run typecheck --workspace @fixora/web
npm run build --workspace @fixora/web
npm run typecheck --workspace @fixora/mobile
npm run doctor --workspace @fixora/mobile
npm run bundle:check --workspace @fixora/mobile
```

The [CI workflow](.github/workflows/application-checks.yml) uses the npm and uv lockfiles. Expo's bundle check exports JavaScript for Android and iOS. A native installation is tested separately with Expo Go or a simulator.
