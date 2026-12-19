# Architecture

This document describes the first functional release and its extension points. Steps 3 and 4 implement PostgreSQL 17 with isolated database roles, async pooled sessions, a separate readiness endpoint, and Keycloak authentication for web and native clients. [Database infrastructure](DATABASE.md) · [Authentication architecture](AUTHENTICATION.md) The [requirements](SRS.md) define observable behavior. The [roadmap](ROADMAP.md) determines when components enter the repository.

## System architecture

```mermaid
flowchart LR
    Owner["Device owner"] --> Client["Next.js web client"]
    Mobile["Expo Android and iOS"] <-->|"OIDC with PKCE"| IdP["Keycloak"]
    Client <-->|"OIDC with PKCE"| IdP

    subgraph App["Fixora application trust boundary"]
        API["FastAPI HTTP and live session adapters"]
        Sessions["Session and passport services"]
        Policy["Procedure eligibility and safety policy"]
        AI["AI adapters, retrieval and evidence analysis"]
        Records[("PostgreSQL")]
        Assets[("Private object storage")]
        API <--> Sessions
        Sessions --> Policy
        Sessions <--> AI
        Sessions <--> Records
        AI --> Records
        AI --> Assets
    end

    Client <-->|"HTTPS and WSS"| API
    Mobile <-->|"Bearer access token"| API
    API -->|"Validate identity tokens"| IdP
    IdP --> Identity["Separate identity database"]
    AI <-->|"Authorized inference inputs and typed results"| Provider["Approved AI and speech providers"]
    Reviewer["Authorized reviewer"] -->|"Approve versions and withdraw procedures"| API
```

## Monorepo and responsibilities

| Location | Responsibility |
| --- | --- |
| [Web](../apps/web/) | Account and device UX, capture controls, session playback, visual overlays, citations and summary views. Browser state reconciles with the server's acknowledged state. |
| [Mobile](../apps/mobile/) | Expo native authentication, protected navigation, profile and connection preview. Reuse application contracts and accessible interaction patterns for future native live guidance. |
| [Backend](../backend/) | FastAPI endpoints under `/api/v1`, live-session transport, consent, authorization, procedure eligibility, state transitions, summaries and persistence via repository interfaces. |
| [AI](../ai/) | Injectable adapters for retrieval, model inference, audio, vision and evidence assessment. Return typed proposals and citations. Backend policy owns side effects and user-facing guidance. |
| [Simulation](../simulation/) and [IoT](../iot/) | Future simulation assets and rules, and separate telemetry ingestion and device identity. Use versioned contracts with Passport and approved procedures. |
| [Infrastructure](../infrastructure/) | Environment definitions, deployment, provider and secret configuration, monitoring and disaster recovery. |

Transport adapters depend on typed application services. Services own authorization, transaction boundaries and policy. Repository adapters implement persistence and provide the scoped read interfaces shown between AI and the stores. Keep initial AI adapters in the backend deployable and isolate provider code behind interfaces for evidence, retrieval and synthesis. Expensive ingestion and optional inference workers can move outside the request process when measured load warrants it.

## Implemented identity boundary

Keycloak's `fixora` realm issues access tokens for `fixora-api` to the confidential web client and native public client. The API validates signing keys, token type, issuer, audience, authorized client, expiration and roles before provisioning or loading the caller's profile from PostgreSQL. The unique issuer/subject pair identifies the account. Web tokens stay on the server, native tokens use SecureStore, and both clients protect application routes. The API owns resource and role authorization. See the [authentication guide](AUTHENTICATION.md) for sequence diagrams, token lifetimes, roles and deployment requirements.

## Implemented device passport boundary

Device registration and owner-reported history use the verified active profile ID to scope repository queries. A private device owns its dated passport entries, which are removed through transactional foreign-key cascades on deletion. User-supplied model fields are matched against a separate reviewed model registry. Live guidance eligibility stays disabled until the model and approved procedure requirements are established. [Device passport architecture and API](DEVICE_PASSPORT.md)

## Real-time camera and voice

Step 6 implements authenticated WebSocket transport connecting web and native clients to FastAPI, with independent media consent, bounded queues, client reconnect and PostgreSQL-backed lifecycle state. The gateway uses a transport-only adapter and a development test-tone source. Session metadata is visible from the associated device passport. The provider, approved procedure and safety workflow portions below describe subsequent stages. [Live streaming architecture](LIVE_MEDIA_STREAMING.md) · [Media protocol](MEDIA_PROTOCOL.md)

Use HTTPS to create a session after verifying its owner, target model and live-processing consent. A short-lived connection ticket is bound to the session and owner and delivered over HTTPS. Authenticate the upgrade with the permitted origin and identity context. Exchange the ticket over the protected socket before accepting media. Avoid placing tickets in URLs. Enforce media type, size, rate and duration limits and close expired or revoked connections.

The pilot uses WSS for typed session events, audio chunks and sampled camera frames. The client maintains local preview while the backend accepts bounded evidence windows, drops stale frames and rejects replay and out-of-order transitions. The model provider's streaming protocol terminates inside its backend adapter. The approved speech adapter receives checked text and sends synthesized audio back through the application. User interruption cancels playback and invalidates queued audio for the previous turn. Transport or policy failure clears queues and pauses the workflow. Recovery opens a fresh authorized connection, reloads committed state and requests fresh evidence.

```mermaid
sequenceDiagram
    participant C as Web client
    participant S as FastAPI session service
    participant A as AI evidence adapter
    participant P as Application policy
    participant T as Approved speech adapter

    C->>S: Create session with device and consent
    S-->>C: Return scoped connection ticket
    C->>S: Authorize socket then send bounded audio and fresh frames
    S->>A: Request typed observation and workflow candidate
    A-->>S: Return proposal and evidence references
    S->>P: Check current state, source, evidence and risk
    alt Eligible approved instruction
        P-->>S: Approve canonical step text
        S->>T: Synthesize approved text
        T-->>S: Return speech stream
        S-->>C: Send matching text, audio and optional overlay
    else Insufficient evidence or unsafe
        P-->>S: Return pause, clarification or referral
        S-->>C: Send reviewed status and clear prior guidance
    end
```

Pilot measurements will decide whether the next release moves media to WebRTC with ICE and TURN where needed. The authenticated control channel still owns signaling, step outcomes and consent. A future media gateway would bind tracks to the same session and exercise the same validation and shutdown controls.

## Agent orchestration and verification

Use a persisted state machine initially. Model calls can propose a symptom classification, approved step identifier, observation or clarifying question category. Give the orchestration layer bounded, read-only tools for approved device metadata and document retrieval. Consider LangGraph if the state machine needs durable branching across workers. A model decision cannot authorize a tool or write a session transition.

Each procedure version defines preconditions, step IDs, permitted evidence sources, required views or user confirmations and bounded retries. Evidence carries a session ID, step ID, capture timestamp and frame ID where applicable. The application compares fresh observations against the step predicates and records the classification. If a procedure permits attestation, record the result as user-reported. Use a transaction with an expected state version and idempotent event identity to prevent duplicate advancement. Recheck withdrawal, consent and risk before committing progress and before issuing a new instruction.

```mermaid
flowchart TD
    Intake["Confirm identity, symptom and permission"] --> Eligible{"Approved model and eligible procedure?"}
    Eligible -->|"No or unresolved"| Refer["Stop actionable guidance and refer"]
    Eligible -->|"Yes"| Guide["Deliver current approved step and citation"]
    Guide --> Observe["Check current evidence and hazard signals"]
    Observe --> Decision{"Policy and evidence decision"}
    Decision -->|"Hazard or withdrawal"| Refer
    Decision -->|"Unclear and retry allowed"| Clarify["Pause and request admissible evidence"]
    Clarify --> Observe
    Decision -->|"Evidence unresolved after retries"| Pause["Record unresolved state and offer referral"]
    Decision -->|"Step criteria met"| Save["Commit outcome with evidence classification"]
    Save --> More{"More approved steps?"}
    More -->|"Yes"| Eligible
    More -->|"No"| Summary["Write final passport summary"]
    Refer --> Summary
    Pause --> Summary
```

The application watches for stop and hazard events throughout the session. A terminal stop invalidates queued overlays and speech. Raw evidence stays in bounded transient buffers. The durable outcome records approved references, the decision and its evidence classification.

## Retrieval-augmented generation

Review rights and source authenticity before ingesting a manufacturer document. Record document ID, hash, model and variant applicability, locale, revision, page or section and review status. Parse and chunk in a controlled job and publish the approved revision and index together. Apply exact applicability and authorization filters before ranking. Begin with metadata and lexical search. Introduce embeddings and pgvector after comparing retrieval variants on the same held-out queries. Use only approved procedure text for actionable instructions, with citations resolved by the application. Missing, withdrawn or conflicting sources block that instruction.

```mermaid
flowchart LR
    Manual["Manufacturer document"] --> Review["Rights, applicability and content review"]
    Review --> Version["Versioned manual and approved procedure"]
    Version --> Index[("Scoped search index")]
    Symptom["Confirmed model, locale and symptom"] --> Filter["Filter model, revision and access"]
    Index --> Filter
    Filter --> Rank["Rank applicable evidence"]
    Rank --> Cite["Resolve citations and approved step IDs"]
    Cite --> Gate{"Applicable approved evidence?"}
    Gate -->|"Yes"| Proposal["Return cited candidate to application policy"]
    Gate -->|"No"| Abstain["Request clarification or abstain"]
```

## Visual explanations

Vision analysis proposes a component identifier, frame timestamp, normalized image-space region and evidence quality flags. The backend checks that the component belongs to the current step and that the evidence is fresh. The client adjusts the region for rotation, mirroring and letterboxing. Hide stale or ambiguous regions when the device or camera moves and keep the approved text available. Add tracking and segmentation only after evaluation shows they improve alignment and lower wrong-component highlights. Future AR and twin components can reuse stable component identifiers.

## Data and security boundaries

| Store | Responsibilities |
| --- | --- |
| PostgreSQL | Authoritative owner and device mappings, consent, procedure metadata, session progress, summaries, review and deletion status. |
| PostgreSQL search and pgvector | Rebuildable search data for the approved corpus. Permission and applicability filters apply before ranking. |
| Private S3-compatible storage | Approved source assets where rights permit. Apply encryption and restricted, audited access with separate lifecycle policies. Pilot user media is ephemeral. |
| Redis, later if justified | Short-lived coordination, rate limits and connection metadata. PostgreSQL remains authoritative for durable state. |
| Neo4j and PostGIS, later if justified | Graph relationships with source provenance and geospatial lookup for supported technician services, respectively. |
| IoT storage, later | Authenticated telemetry with its own consent, ingest limits and expiry policy. The device passport receives derived maintenance events. |

Validate identity and owner or role access at each HTTP endpoint, live channel and repository query. Scope provider credentials to the server, and send the minimum approved evidence. Keep media and transcript content out of routine logs. Treat remote content and tool responses as untrusted. Analyzed data can inform a proposal, while policy enforces allowable tool access and outcomes. [Safety, consent and deletion rules](SAFETY_AND_PRIVACY.md)

## Ecosystem extension points

| Modules | Integration boundary |
| --- | --- |
| Live, Vision, Diagnose and Verify | Share versioned session events, media and observation interfaces, approved component IDs and procedure rules. A richer detector or diagnosis model returns the same class of scoped proposals to application policy. |
| Sense and Graph | Link fault signatures, candidate causes and source provenance to versioned device and component IDs. Use retrieved relationships as diagnosis evidence subject to the same eligibility checks. |
| Twin and Simulate | Reference approved component and procedure IDs. Keep simulation progress in a separate record type from live session evidence. |
| Passport and Protect | Keep the device passport as the owner-facing history. Accept derived maintenance events from independently authorized telemetry ingestion. |
| Connect, Parts and Decide | Share verified device and variant IDs. Give each user-visible referral, compatibility claim or recommendation its own sourced decision or disclosure record. Require owner approval before transferring session data. |
| Local and Learn | Version reviewed procedure text and voice settings by locale. Use independently approved, consented evaluation datasets for learning and require explicit promotion before updated artifacts can affect live guidance. |

## Scalability strategy

Start with a single deployable and a managed or locally containerized relational store appropriate to the environment. Track session connection count, intentional frame drops, provider quota errors, response latency and cost per session. Bound media and work queues and enforce per-user and global quotas. Persist only the state needed for safe reconnects. Scale HTTP replicas and connection capacity independently when traffic data justifies splitting the media gateway. Split document ingestion or model serving into workers when their CPU, GPU or throughput requirements differ. Adopt a broker only after durable asynchronous jobs require retry and backpressure beyond the initial deployment.
