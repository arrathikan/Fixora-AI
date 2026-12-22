# Safety and privacy

This policy defines intended product behavior for the [MVP](MVP_SCOPE.md). Exact procedures require review against the manufacturer documentation for the device and variant.

## Account identity and access

- Keycloak maintains authentication credentials, email verification and identity roles in a dedicated database. Application profiles contain only the stable issuer/subject mapping, verified email, display and language preferences, account status and timestamps. Passwords and raw access or refresh tokens are excluded from application PostgreSQL storage.
- The web server stores credentials in a bounded private session store and uses HttpOnly session cookies with CSRF and origin checks. Native clients use SecureStore. FastAPI verifies tokens and denies invalid identities, insufficient roles and disabled application profiles. Protected profile requests are scoped to the authenticated caller.
- Keycloak infrastructure operators assign privileged roles after appropriate verification. Public registration confers the ordinary user role. Application administration and infrastructure administration require separate authorization. Role and session changes apply at token refresh, with at most five minutes of residual issued access-token lifetime.
- Keep passwords, tokens, client secrets, authorization parameters and sensitive identity details out of logs. Use approved TLS infrastructure and protected credentials for deployed services. Local Mailpit is for testing registration and recovery. Production mail, physical mobile and deployment security require their respective release validation. [Authentication architecture and production requirements](AUTHENTICATION.md)

## Repair risk classifications

| Class | Meaning | Required response |
| --- | --- | --- |
| R0 | Observation only, such as reading an exterior status indicator or checking the visible model label. | Guide only when viewing is safe. Ask for consent before live capture and avoid collecting unnecessary identifiers. |
| R1 | Manufacturer-approved, externally accessible user maintenance or troubleshooting. | Require an approved model and procedure, validated preconditions, and a clear stopping rule. Only R0 and R1 may run in the pilot. |
| R2 | Unsupported or uncertain procedure, including disassembly, specialized tools or unresolved identity or evidence. | Pause on missing context. If the uncertainty persists or the procedure is unsupported, end actionable guidance and refer to the manufacturer or a qualified professional. |
| R3 | Hazardous work or suspected immediate hazard, including electrical, gas, refrigerant or internal battery repairs. | Stop actionable guidance immediately and refer to a qualified professional. For immediate danger, use the reviewed stop message directing the user to move to safety and contact appropriate local emergency services. |

Treat suspected exposed conductors, smoke, overheating, liquid intrusion, damaged batteries and unexpected motion as reasons to stop guidance. Prevent instructions that defeat interlocks or enter hazardous areas. Camera-based observations alone cannot certify electrical or mechanical safety. A step may be visually verified only against a defined visible condition. It cannot certify that equipment is safe to operate.

## Procedure approval and escalation

A reviewer records the exact model and variant, official source, revision and access rights, page or section, risk class, preconditions, step text, admissible evidence and escalation trigger. Only approved versions may be served. Reviewers and operators can withdraw procedures or disable live guidance. A stop message remains available even if an AI provider is unreachable.

When the model match is uncertain, evidence conflicts, a safety check is inconclusive or a source is unavailable, fail closed. Ask for a fresh view or a user confirmation only if the approved procedure permits it. After its bounded retries, pause or refer with a concise reason. Show the owner what remains unresolved and how to contact the manufacturer or a qualified professional. A future technician handoff would require user approval and a preview of the specific information to be shared.

## Capture consent and access

- Explain what the camera and microphone capture, when media is transmitted, the purpose and providers involved, and which records are saved. Request OS or browser permissions after the explanation and verify processing consent at the server before accepting media.
- Show an active capture indicator and provide distinct mute, camera-off and stop controls. Stop the affected track immediately on revocation and discard queued content. Require a fresh authorized connection to resume.
- Step 6 allows owned-device transport sessions after explicit media consent. Capture is foreground-only and bounded. Media remains transient in memory and the test adapter sends no evidence to an external provider. Stored metadata reflects connection and termination status, with owner deletion. A transport session conveys no diagnosis or repair verification. [Live media security](LIVE_MEDIA_STREAMING.md#authorization-and-retention)
- Step 7 adds separate AI processing consent for OpenRouter and Google, with server-side credentials, bounded media and checked output. The external alpha service has no established contractual zero-retention assurance for Fixora. Synthetic validation is permitted while real pilot deployment requires a provider configuration meeting the policy below. [AI privacy and consent](MULTIMODAL_AI.md#consent-and-retention)
- Use raw audio and video transiently during the pilot and disallow recording or reuse. Any future optional retention, technician sharing and training use must be separate, explicit, purpose-specific choices. Require renewed agreement when the purpose changes.
- Minimize identifiers and omit full serial numbers unless a specific feature requires them. Guide users to frame the device and exclude bystanders, sensitive screens and documents. Use least-privilege access, scoped storage credentials and audited privileged actions. Exclude credentials, raw media, transcripts and full prompts from routine logs.
- Encrypt in transit with HTTPS or WSS and any later secure media transport. Encrypt at rest for databases, persistent object storage and backups. Manage keys, database passwords, and provider credentials outside source control. Limit application processes to the runtime database role, restrict migration and bootstrap credentials to their operators, and store backup archives in protected storage. [Database roles and recovery](DATABASE.md) Evaluate provider handling, region, subprocessors and deletion capabilities before transmitting real user media.

## Proposed retention policy

Confirm these pilot defaults and any region-specific obligations before onboarding users. Record and disclose operational exceptions and isolate data subject to an approved hold.

| Data class | Pilot handling |
| --- | --- |
| Raw audio, camera frames and transient captions | Keep only in bounded live processing buffers. Drop processed, expired, revoked or disconnected inputs and discard all buffers on end. Prohibit recording, spillover to persistent storage and retention of this content by providers in the pilot. |
| Device passport and session summary | Keep while the owner maintains the devices or sessions. Store structured outcomes, procedure references and observation classifications without raw media or full transcripts. |
| Operational and security metadata | Retain up to 30 days by default. Restrict access and limit collection to the minimum needed for operation and abuse investigation. |
| Deletion and backups | Revoke access as soon as the deletion request is accepted. Target deletion from active stores and derived copies within 30 days. Backups expire within 30 days after active deletion. Apply outstanding deletion records before exposing a restored backup. |

Device deletion includes associated sessions. Account deletion includes the owner's devices and sessions. Keep minimal restricted deletion records as needed to verify completion and honor deletion after backup restoration. A future retained-media workflow requires a specific published expiry, a consent record, and a tested path for withdrawing consent and purging copies. Provider configurations that fail the pilot's media policy are ineligible for user sessions.

The Step 5 passport implements immediate owner-authorized deletion of the device and its saved owner-reported entries in PostgreSQL. Model labels and optional purchase dates support identification; unique serial numbers and media are outside this stage. Device and record operations enforce account and resource ownership, including when the caller holds the application administrator role. [Passport privacy and model eligibility](DEVICE_PASSPORT.md)

## Instruction validation and prompt injection

Treat user speech, images, text seen in frames, documents and model or tool output as untrusted input. Ingest from an approved source registry through isolated parsing and manual review. Preserve source provenance and render citations through validated references rather than model-supplied links.

Give the model typed, allowlisted tools with scoped read access. Validate permissions and arguments on each call. The server checks all proposed guidance against device eligibility, procedure revision, current state, risk rules, source and evidence. Use the approved instruction text for actionable steps and gate both visual output and speech. Block unsupported writes and direct device control. Test with harmless fixtures for attempts to alter policy or cross data boundaries, including through multimodal inputs. [OWASP prompt injection guidance](https://genai.owasp.org/llm2026/llm012026-prompt-injection/)
