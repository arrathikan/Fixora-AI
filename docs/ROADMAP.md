# Development roadmap

Each stage has prerequisites and an acceptance criterion. Dependencies refer to stage numbers. Stage 20 can release the supported MVP after its release gates pass. Later capabilities can develop in parallel on separate tracks and require their applicable gates before exposure.

| Stage | Deliverable | Depends on | Acceptance criteria |
| --- | --- | --- | --- |
| 1 | Project foundation | Repository inspection | Required layout and design documents exist. Links, diagrams, ignore rules and change scope are reviewed. |
| 2 | Backend and frontend initialization | 1 | FastAPI, Next.js and Expo start from documented commands. CI checks API health, the web build and Android and iOS bundle exports. No device or AI features are required here. |
| 3 | Database infrastructure | 2 | Compose starts PostgreSQL 17 with pgvector and PostGIS. A restricted runtime role passes readiness and transaction checks. The migration role applies and rolls back the baseline on a disposable database. [Database setup](DATABASE.md) |
| 4 | Authentication and authorization | 2, 3 | Owners can register, sign in and sign out. Access tests cover token expiry and isolation between accounts. Covers FR-001 and NFR-001. |
| 5 | Digital device passport | 3, 4 | An owner can save and view a device and its session history. Model eligibility and deletion behavior can be tested. Covers FR-002, FR-010 and FR-011. |
| 6 | Live camera and voice communication | 2, 4, 5 | A browser streams bounded audio and fresh frames to an authenticated session and receives test audio. Permission denial, interruption, disconnect and resume follow FR-003, FR-004 and NFR-004. |
| 7 | Multimodal AI integration | 6 | An approved provider adapter returns typed observations on consented or synthetic evidence and handles timeouts and quota failures. Raw provider responses stay behind the application policy boundary. Supports FR-013. |
| 8 | RAG and knowledge retrieval | 3, 5 | Reviewers can publish and withdraw an authorized, model-specific manual revision. Tests verify correct citations and abstention for missing, conflicting or withdrawn sources. Covers FR-005 and FR-012. |
| 9 | Agentic AI workflows | 5, 7, 8 | The state machine issues only eligible approved steps, persists progress and stops on policy failure or unsupported requests. Covers FR-006, FR-009, FR-010 and NFR-009. |
| 10 | Visual explanations | 7, 9 | The client renders an aligned highlight for a supported component and suppresses it for stale or uncertain evidence, with text available. Covers FR-007 and NFR-005. |
| 11 | Repair step verification | 9, 10 | Evidence, retry, ambiguity, blocked and completed paths pass for each allowlisted procedure. Retries cannot advance twice. Final summaries distinguish observed, reported and unresolved outcomes. Covers FR-008 and NFR-008. |
| 12 | Custom computer vision models | 10, 11 | A versioned prototype is tested on held-out devices and conditions. Report per-class precision and recall and compare against the pilot baseline. |
| 13 | Audio fault diagnosis | 7 | Evaluate a baseline for approved acoustic conditions with class-level metrics, noise slices and an unknown category. Use a rights-cleared audio corpus. |
| 14 | Multimodal fault fingerprints | 12, 13 | Evaluate fusion against vision-only and audio-only baselines. Add sensor evidence once Stage 18 supplies suitable telemetry. Report subgroup errors and uncertainty. Covers part of FUT-002. |
| 15 | Knowledge graph | 8, 9 | A prototype resolves device-to-component and symptom-to-cause relations with source provenance. Report whether graph retrieval improves held-out reasoning cases. Covers part of FUT-002. |
| 16 | Digital twin and repair simulation | 9, 10 | A supported model has reviewed geometry, stable component IDs and at least one approved practice flow. Simulation cannot write verified repair outcomes to the live passport. Covers FUT-003. |
| 17 | Technician and spare parts ecosystem | 4, 5, 8 | Test an owner-authorized technician intake and verified model-to-part compatibility. Evaluate repair-versus-replacement estimates with visible assumptions before adding Fixora Decide. Covers FUT-004. |
| 18 | Predictive maintenance | 4, 5 | Authenticate telemetry from opted-in devices and test retention. Evaluate predictions against defined alert burden and lead-time targets for the supported device cohort. Covers FUT-005. |
| 19 | MLOps and AgentOps | 7, 8, 9, 11 | Track approved model, corpus, prompt and policy versions, cost and evaluation provenance. A failed quality gate blocks promotion and a rollback is tested. Train on repair outcomes only after consent and retention controls are validated. Covers FUT-006. |
| 20 | Testing, security and public deployment | 4–11 for MVP. Relevant stages for any added capability. | Pass end-to-end, accessibility, security, privacy, safety, latency and cost gates. Exercise rollback, deletion and incident controls. Deploy only approved models, procedures, languages and regions. |

Native live guidance and Tamil and Sinhala localization can start after stages 6 and 9 establish stable session and procedure contracts. Each requires its own eligibility, accessibility and safety review under FUT-001 before publication. Build tests into each stage. Stage 20 verifies that the integrated system and the operating procedures are ready for real users. [Release gates](AI_EVALUATION.md#release-gates)
