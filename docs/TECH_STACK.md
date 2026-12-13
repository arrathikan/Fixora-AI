# Technology plan

The selections below are planned dependencies. Add each when its roadmap stage needs it and record the supported versions in the corresponding lockfiles and build definitions.

## Selected MVP technologies

| Area | Selection and purpose | Reason and alternative |
| --- | --- | --- |
| Web UI | Next.js, React, TypeScript and Tailwind CSS for account and passport views, camera controls, overlays and accessible guidance. | Reuse typed session state and component conventions across the web app. A Vite-based React SPA is viable when server rendering and routing conventions offer little value. |
| API and domain | Python, FastAPI and Pydantic for HTTP and live-session contracts, validation and typed proposals. | Python shares tooling with the planned AI components. Django and Django REST Framework are viable if integrated administration and ORM become stronger requirements. |
| Persistence | PostgreSQL, SQLAlchemy and Alembic for authoritative state, transactions, queries and migrations. | Ownership, versioned procedures and workflow transitions benefit from relational constraints. SQLite can support isolated tests where its transaction and locking differences are immaterial. PostgreSQL and pgvector use the PostgreSQL License. [PostgreSQL license](https://www.postgresql.org/about/licence/) · [pgvector license](https://github.com/pgvector/pgvector/blob/master/LICENSE) |
| Documents | A private S3-compatible object store for authorized manuals and versioned assets, with PostgreSQL metadata and lexical retrieval. | Durable objects sit behind scoped access. Select an approved local S3-compatible server, MinIO where applicable, or AWS S3 for the hosted setup. Storage operating costs and license terms are part of selection. |
| Identity | OIDC for authentication, with Keycloak as a self-hosted candidate and a managed OIDC service as an alternative. | The application owns domain authorization. Evaluate hosted cost, support, operator workload and data region before selecting a deployment. |
| Media | HTTPS plus authenticated WebSocket for pilot audio, sampled camera frames and typed events. | Uses the initial FastAPI deployment and enables policy mediation. Reassess for WebRTC if the pilot cannot meet latency or network resilience targets. |
| AI and speech | Provider-neutral interfaces, with Gemini Live a candidate for streaming multimodal understanding and an approved text-to-speech adapter for checked step text. | Use typed observations and isolate media handling, cost and failure modes. Evaluate an alternative multimodal API or a self-hosted model alongside a speech-to-text and text-to-speech pipeline. [Gemini Live capabilities](https://aistudio.google.com/docs/live-api) |
| Workflow and retrieval | Typed Python state machine, an approved source registry and model-filtered RAG. | Deterministic transitions support replay and audit. Consider LangGraph for durable multi-worker branching, LangChain for useful provider adapters and pgvector if semantic retrieval improves measured quality. |
| Local and delivery tooling | Docker and Docker Compose once services need local orchestration, GitHub Actions for checks, and a managed environment such as AWS for the pilot. | Keep the development environment reproducible. Compare managed container and database services with self-managed hosting based on traffic, operations and costs. |

## Later and experimental dependencies

| Capability | Candidates and purpose | Adoption criterion or alternative |
| --- | --- | --- |
| Native clients | React Native and Expo for camera, audio and native interaction. | Confirm mobile permissions, transport and use cases. Keep a responsive web client for users who do not need native capabilities. |
| Vision and visual guidance | OpenCV for image processing, YOLO for detection, SAM for segmentation, SigLIP for visual retrieval and similarity. Object tracking and temporal action recognition for persistent overlays and step evidence. | Compare with reviewed component templates and the pilot vision adapter on the same held-out cases. Review model and weight terms before use. |
| Audio and predictive models | Librosa for acoustic preprocessing, Scikit-learn and XGBoost for classical baselines, PyTorch for learned vision, audio and multimodal models. | Begin with interpretable baselines. Add more complex models when held-out performance and operating cost justify them. |
| Knowledge and reasoning | Neo4j for graph relationships, GraphRAG for evidence retrieval over those relationships, explainable AI techniques for interpretable attribution and uncertainty. | Compare with PostgreSQL relationships and lexical or vector RAG before requiring a separate store. |
| 3D and AR | Blender for asset creation, Three.js for browser 3D, ARKit and ARCore for native spatial overlays. | Start with 2D overlays and use glTF assets with stable component identifiers for later twins. Evaluate platform and device coverage. |
| Tools and realtime | MCP for scoped tool adapters, WebRTC for low-latency media, MQTT for device telemetry, RabbitMQ for jobs, Redis for short-lived coordination. | Use in-process or transactional patterns until isolation, durability, latency or scale requires the additional components. |
| Technician discovery | PostGIS for geospatial queries and distance filters. | Adopt if the directory needs geographic search and the approved privacy policy permits it. |
| ML and operations | MLflow for experiment tracking and registries, DVC for rights-cleared data versions, Langfuse for redacted agent traces, Prometheus for metrics and Grafana for dashboards. | Begin with structured metadata and managed metrics. Compare self-hosted operations and hosted retention or trace costs before expanding. |

## Licensing and cost

- Review licenses for the exact version and distribution of each package, container image, model weight, dataset, 3D asset and source document. Track rights to use, modify and distribute each asset. Review manuals separately because public availability alone does not establish reuse rights.
- Ultralytics offers AGPL and enterprise licensing paths. Decide which path fits the intended distribution and service model before adopting its implementation or weights. Review alternative detectors and their terms in the same process. Fixora AI's own repository license is pending maintainer selection. [Ultralytics licensing](https://www.ultralytics.com/license)
- Model pricing and data terms vary by provider, model, region, billing tier and modality. Choose a production-eligible plan that meets the media policy. A prototype tier's handling terms may differ from a production plan. Confirm applicable limits, age and regional eligibility, safety terms, data use and retention before onboarding users. [Gemini pricing](https://aistudio.google.com/docs/pricing) · [Gemini terms](https://aistudio.google.com/docs/terms)
- Budget for streaming audio and images, text, speech synthesis, embeddings, retries, storage, compute and network egress or TURN. Attribute shared indexing separately and include allocated cost in cost-per-session reporting. Use media limits, request deadlines, usage quotas and a budget control. Review measured cost by task and session duration before public release. [Cost and latency measurement](AI_EVALUATION.md)
