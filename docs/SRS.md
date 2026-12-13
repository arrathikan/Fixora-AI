# Software requirements specification

## Scope and roles

This specification describes the first functional release. Requirements marked future define product boundaries for later releases. The [MVP scope](MVP_SCOPE.md) defines the initial task families. The [safety and privacy policy](SAFETY_AND_PRIVACY.md) governs eligibility, evidence and data handling.

| Role | Responsibility and access |
| --- | --- |
| Visitor | Views product scope and creates an account. Has no access to devices or sessions. |
| Device owner | Manages their devices, sessions, preferences and deletion requests. May stop a session at any time. |
| Content and safety reviewer | Reviews sources, exact model applicability, allowed steps and hazard rules before publication. May withdraw an unsafe or superseded procedure. |
| Operator | Manages service configuration, release controls and incident response. Routine operational access excludes user media and repair content. |
| Qualified technician | Receives owner-initiated referrals outside the MVP. A consented handoff and marketplace role are future capabilities. |

## Functional requirements

| ID | Requirement | Acceptance criterion |
| --- | --- | --- |
| FR-001 | Register and authenticate device owners through the identity provider. | A verified identity can sign in and out. An expired or unauthorized session cannot access protected resources. |
| FR-002 | Register a device by category, manufacturer, model and applicable variant. | A saved device appears for its owner. An ambiguous or unsupported model cannot start live guidance. |
| FR-003 | Ask for separate camera and microphone permissions and obtain informed consent before processing. | No track is published without the corresponding permission and processing consent. Mute, camera-off and end controls stop the relevant transmission. |
| FR-004 | Provide live camera and two-way voice interaction with text guidance. | A supported browser sends current evidence and receives approved spoken and text guidance. User interruption cancels queued playback. A disconnect pauses the procedure and forces a fresh evidence check after resume. |
| FR-005 | Retrieve model-specific manufacturer guidance from the approved corpus. | The selected document and revision match the device allowlist. Every actionable step cites a page or section, and missing or conflicting sources prevent guidance. |
| FR-006 | Follow an approved structured workflow and offer only permitted next steps. | A valid flow issues one current step. A proposed action outside the approved procedure or prerequisites is blocked before rendering or speech. |
| FR-007 | Highlight visible components relevant to the current step. | A current frame with sufficient visibility displays the reviewed label at the correct region. Stale, mismatched or occluded observations suppress the highlight. |
| FR-008 | Verify observable step outcomes using the procedure's evidence rules. | A matching fresh observation can advance the step. Stale, missing or contradictory observations cannot advance it. User attestation may advance only a step that explicitly permits it and is recorded as user-reported. |
| FR-009 | Enforce hazard restrictions and escalate to a qualified professional. | Every reference test for a hazardous, unsupported or withdrawn procedure refuses further actionable guidance and gives safe referral advice. Unresolved uncertainty triggers a pause or referral. |
| FR-010 | Persist progress and generate a final session summary in the passport. | Refresh or reconnect recovers the last committed state. A repeated completion event records one outcome. The summary links sources and distinguishes verified, reported and unresolved items. |
| FR-011 | Apply retention choices and support withdrawal and deletion requests. | Ad hoc media recording is disabled in the pilot. The owner can stop processing and delete a session or device, or request account deletion, subject to the published deletion schedule. |
| FR-012 | Version approved model, source and procedure records and support withdrawal. | Only reviewed versions enter the allowlist. Withdrawal blocks new guidance and further instructions on affected active sessions. |
| FR-013 | Record symptom evidence and select a supported workflow or abstain. | An in-scope symptom yields a cited, qualified assessment and workflow when evidence supports it. Ambiguous or out-of-scope inputs lead to a clarifying question, pause or referral. |

## Non-functional requirements

The values below are proposed design and release targets. [Evaluation protocol](AI_EVALUATION.md)

| ID | Requirement | Acceptance criterion |
| --- | --- | --- |
| NFR-001 | Authorize access at every HTTP, live-session and data boundary. | Cross-owner access tests fail consistently, including with a valid session token tied to another resource. No browser bundle exposes provider credentials. |
| NFR-002 | Minimize personal data and encrypt transport and persisted sensitive data. | Tests confirm transport encryption, storage encryption and contents of sampled logs. Expiry and deletion tests cover derived records, object storage and restored backups. |
| NFR-003 | Keep voice interaction responsive under a declared pilot network and workload. | The proposed p95 target is at most 3 seconds from end of utterance to first approved audio played. Report degraded-network and timeout rates separately. |
| NFR-004 | Fail safely on interruptions, overload and unavailable dependencies. | On media loss, stale evidence or policy failure, the system pauses advancement and displays its state. Duplicate or out-of-order events cannot advance the workflow twice. |
| NFR-005 | Support accessible guidance and controls. | Users can operate controls with the keyboard, read the current instruction and status without audio or color, and identify pause and stop controls with a screen reader. |
| NFR-006 | Instrument service health and cost without routine sensitive-content logging. | Each test session correlates media setup, approved response latency and workflow outcome by an opaque identifier. Operators can identify dependency errors and measure usage against defined budgets. |
| NFR-007 | Keep contracts versioned and maintainable. | Typed schemas describe REST and session events. Tests cover authorization, state transitions, the provider adapters and browser failure paths before merges. |
| NFR-008 | Trace and explain user-facing repair decisions. | The system can reconstruct a decision from procedure, policy and source revisions plus its permitted evidence classification. It emits no safety-certification claim. |
| NFR-009 | Constrain model and tool influence over the application. | Input and output controls reject attempts to override policy, read another owner's data or invoke unapproved tools. Server policy controls speech, overlays and writes. |

## User stories

| Story | User need | Requirements |
| --- | --- | --- |
| US-01 | As an owner, I want to save my model so I get applicable guidance and a record of prior work. | FR-001, FR-002, FR-005, FR-010 |
| US-02 | As an owner with my hands occupied, I want one spoken step and a visual cue I can understand. | FR-003, FR-004, FR-006, FR-007, NFR-005 |
| US-03 | As an owner, I want the system to ask for a clearer view or stop when it cannot determine what happened. | FR-008, FR-009, FR-013, NFR-004 |
| US-04 | As an owner, I want to control live capture and remove my records. | FR-003, FR-011, NFR-001, NFR-002 |
| US-05 | As a reviewer, I want to publish and withdraw exact procedure revisions. | FR-005, FR-012, NFR-008 |
| US-06 | As an operator, I want to see failures and cost without collecting repair media. | NFR-002, NFR-006, NFR-009 |

## Main use cases

| ID | Trigger and flow | Exceptions and outcome |
| --- | --- | --- |
| UC-01 | An authenticated owner selects a model, confirms the variant and saves a passport entry. | Ambiguous identities prompt clarification. Unsupported models remain ineligible for live guidance. |
| UC-02 | The owner selects a symptom, approves live media and follows a cited procedure with voice, overlays and evidence checks. | Denied permissions, media loss or insufficient evidence pause the live workflow. Hazard or policy failure stops actionable guidance. |
| UC-03 | The session completes, the owner stops or a referral is issued. The service records final status and a structured summary. | An unresolved item retains its status. A reconnect can recover only the last committed progress. |
| UC-04 | The owner ends capture, deletes a session or device, or requests account deletion. | The system stops transmission and access immediately where applicable and exposes request status through scheduled deletion. |
| UC-05 | A reviewer approves or withdraws a procedure revision with its sources and checks. | Missing approval blocks publication. Withdrawal invalidates active guidance eligibility and remains auditable. |

## System constraints

- Scope is low-risk, externally accessible tasks for approved models and English guidance in the web pilot. A supported browser requires a secure context, working network, camera and microphone for the full live experience.
- A controlled library of licensed or otherwise authorized manufacturer documents underpins every actionable step. A model can suggest observations and approved steps. The application owns eligibility, authorization and state transitions.
- The system uses media under explicit processing consent and approved provider terms. Camera evidence alone cannot certify electrical or mechanical safety.
- The initial backend is one modular application, with versioned interfaces to AI providers and future deployable components.

## Future scope

| ID | Requirement | Future acceptance criterion |
| --- | --- | --- |
| FUT-001 | Support native mobile and reviewed Tamil and Sinhala guidance. | Each supported platform and language meets the respective accessibility, safety and live-media checks. |
| FUT-002 | Extend fault reasoning with custom vision, audio and sensor signatures and graph evidence. | Held-out comparisons demonstrate the contribution of each modality, with citations and calibrated abstention. |
| FUT-003 | Provide interactive device twins and virtual repair practice. | A validated model maps supported components and procedure steps, and simulated outcomes remain separate from actual repair records. |
| FUT-004 | Support technicians, compatible parts and repair-versus-replacement decisions. | Access is user-authorized and recommendations state verified compatibility, provenance and uncertain assumptions. |
| FUT-005 | Detect maintenance risk using IoT signals. | Consented devices submit authenticated telemetry and alert decisions meet predefined lead-time and false-alert criteria. |
| FUT-006 | Improve models and workflows using verified outcomes. | Consented and rights-cleared datasets can reproduce a gated evaluation, support provenance and honor deletion and rollback requirements. |
