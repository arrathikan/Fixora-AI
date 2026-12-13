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

## Planned architecture

```mermaid
flowchart LR
    owner["Device owner"] --> web["Web client"]
    web <-->|"HTTPS and WebSocket"| api["FastAPI application"]
    api <--> ai["Retrieval, AI adapters and step validation"]
    ai --> provider["Approved AI and speech providers"]
    api <--> records[("PostgreSQL")]
    api <--> objects[("Private object storage")]
```

FastAPI owns authorization, consent and repair progress. AI components propose observations and actions within an approved procedure. Application policy validates any guidance before it reaches the user. PostgreSQL owns durable state. The pilot uses a bounded WebSocket media path and starts with a single backend application. See the [architecture](docs/ARCHITECTURE.md) for the workflow and security boundaries.

| Area | Initial selection | Options for later stages |
| --- | --- | --- |
| Clients | Next.js, React, TypeScript and Tailwind CSS | React Native and Expo |
| Backend | Python, FastAPI, Pydantic, SQLAlchemy and Alembic | Independently scaled workers where measurements justify them |
| AI | Multimodal and speech adapters, curated RAG, typed orchestration | Gemini Live candidate for multimodal analysis. LangGraph, LangChain and MCP as needed. PyTorch, Scikit-learn, XGBoost, YOLO, OpenCV, SAM, SigLIP and Librosa for evaluation |
| Data | PostgreSQL and private S3-compatible object storage | pgvector when search evaluation justifies it. PostGIS, Neo4j, Redis, MinIO or AWS S3 where appropriate |
| Realtime and visualization | WebSocket and 2D overlays | WebRTC, MQTT, RabbitMQ, Three.js, Blender, ARKit, ARCore, object tracking and temporal action recognition |
| Operations | Docker, Docker Compose and GitHub Actions as development progresses | Keycloak or managed OIDC, AWS, MLflow, DVC, Langfuse, Prometheus and Grafana |

The [technology plan](docs/TECH_STACK.md) defines which dependencies to introduce at each stage and how to evaluate alternatives.

## Repository structure

```text
apps/
  web/  mobile/
backend/
  app/
    api/  core/  models/  schemas/  repositories/  services/
  tests/
ai/
  agents/  vision/  audio/  multimodal/  rag/  knowledge_graph/
  verification/  training/  evaluation/
simulation/  iot/  datasets/
infrastructure/  scripts/  docs/
.github/
  workflows/
.editorconfig  .env.example  .gitignore
CONTRIBUTING.md  README.md  SECURITY.md
```

## Roadmap and current status

**Step 1 is the repository foundation.** The repository contains documentation, directory placeholders and baseline configuration. Application code, CI jobs, infrastructure, AI integrations and model training are future work. No performance results are available.

The [20-stage roadmap](docs/ROADMAP.md) begins with application scaffolding, database infrastructure and identity. It then adds the device passport, live media, manual retrieval and verified guidance. Optional research and ecosystem features follow separate development tracks. Public release depends on the MVP safety, privacy, reliability and evaluation gates.

- [Project vision](docs/PROJECT_VISION.md)
- [Software requirements specification](docs/SRS.md)
- [MVP scope and release criteria](docs/MVP_SCOPE.md)
- [Safety and privacy policy](docs/SAFETY_AND_PRIVACY.md)
- [AI evaluation plan](docs/AI_EVALUATION.md)
- [Contribution guide](CONTRIBUTING.md)
- [Security reporting](SECURITY.md)
