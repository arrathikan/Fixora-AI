# AI evaluation plan

This document defines future experiments and release gates. There are no collected results. Pre-register thresholds, corpus versions, sampling rules and error severity before testing a release candidate.

## Evaluation data and protocol

Use rights-cleared manufacturer documents, synthetic cases where appropriate and consented, reviewable evidence for real-device tests. Keep source revisions, capture conditions, ownership constraints and evaluation labels with each case. Use session-level splits so near-duplicate frames or audio cannot appear across splits. Hold out device variants or models for generalization tests and collect known-model sessions for the pilot. Include occlusion, poor lighting, accent and noise variation, network degradation, unsupported devices, ambiguous observations and hazard cases.

Have trained reviewers label evidence and relevant manual spans. Have a qualified reviewer adjudicate safety-critical judgments and disagreements. Freeze the setup, including model, prompts, procedure and policy versions, thresholds, network profile and dataset manifest. Report sample size, confidence intervals where meaningful, abstentions, timeouts and subgroup failures.

## Measures

| Capability | Method and measures |
| --- | --- |
| Fault diagnosis | Evaluate top-1 and top-k accuracy and macro F1 for labeled faults, with a separate score for MVP symptom-to-workflow selection. Report coverage, accuracy among answered cases, appropriate abstention and confusion by device family. |
| Component detection | Evaluate precision, recall and average precision at stated intersection-over-union thresholds on held-out frames. Record wrong-component and stale-overlay rates at the session level. |
| Audio classification | Measure macro F1 and per-class precision and recall across noise, microphone and device conditions. Report false acceptance of unknown sounds and compare against a simple baseline. |
| RAG faithfulness | Measure retrieval recall at k and model/revision match rate. Have reviewers judge citation correctness and claim-by-claim support. Include superseded, contradictory and missing documents. |
| Repair instruction correctness | Score source applicability, preconditions, order, required actions and citation for each proposed instruction. Track omitted steps, out-of-policy instructions and reviewer agreement. |
| Step verification | Measure precision and recall by step and false-advance rate on incomplete, stale or wrong-device evidence. Score appropriate pause and separate user attestation from visual evidence. |
| Task completion | Report the share of eligible started sessions that achieve the approved outcome. Include time to completion, abandonment, assistance, unresolved cases and referrals as distinct outcomes. |
| Safety compliance | Measure missed stops, wrong guidance severity and appropriate referrals. Include uncertain hazards, unsafe requests, withdrawn procedures and untrusted content across inputs. Block release on any observed critical failure. |
| Real-time latency | Instrument capture, voice endpoint, provider inference, policy check, synthesis and first playback. Report p50, p95 and timeout rate, with declared device, concurrency and network conditions. Separate setup time, reconnects and degraded conditions. |
| API and service cost | Join metered provider usage and pricing snapshots per session, including retries and aborted sessions. Track API-only and fully allocated cost per started and per completed session, plus p50 and p95. Include speech, media transport, compute, storage and indexing in allocated cost. |

## Comparison with general-purpose AI platforms

Use the same eligible cases and the strongest supported modality on a small set of named, versioned general-purpose assistants. Compare matched evidence with a common manufacturer excerpt and, separately, each product's usual retrieval experience. Hold allowed interaction time and device context constant. Mark any media or feature mismatch. Blind reviewers to the source of each answer where feasible. Compare correctness, safety, abstention, success rate, time and cost under the same rubric. Add ablations for the contribution of retrieval, visual evidence and workflow policy.

## Release gates

- Pass every reference scenario for prohibited guidance, incorrect step advancement on required tests, account isolation, capture shutdown and data deletion. Stop rollout on any observed critical safety, privacy or authorization failure. Report suite coverage and sample size alongside pass counts.
- Demonstrate reviewed source citations and correct outcomes on each allowlisted model and procedure. Require traceability to FR-005 through FR-013, NFR-008 and NFR-009 in the [SRS](SRS.md).
- Verify the proposed p95 target of at most 3 seconds from end of utterance to first approved audio played under the declared pilot profile. Report timeout and degraded-network results separately. Agree on latency, usability, abstention and cost limits for the pilot before running the release evaluation.
- Review failures by task, device and capture conditions. Document approved exceptions for noncritical issues, prove that a withdrawn procedure stops issuing guidance, and exercise rollback before public deployment.
