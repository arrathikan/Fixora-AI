# Project vision

## Mission

Help people maintain supported devices with guidance they can follow, sources they can inspect and clear handoffs when a qualified professional is needed. Over time, build a device history that makes repeat faults and maintenance decisions easier to understand.

## Target users and problems

| User | Problem | Intended value |
| --- | --- | --- |
| Device owners and caregivers | The correct manual is hard to find, jargon obscures the next action, and troubleshooting occupies both hands. | Model-specific guidance through voice and visual cues, with accessible text and a record of the outcome. |
| Support teams and repair technicians | Reports omit device identifiers, symptoms or steps already attempted. | A user-controlled handoff with a concise history and the provenance of any observations. |
| Small organizations managing devices | Maintenance history is fragmented across people and records. | A device passport and, in later releases, shared maintenance workflows and fleet monitoring. |

## Value proposition

Fixora AI ties live evidence to an approved procedure for a specific device model. Each step can carry a manual citation, an expected observable result and a way to report uncertainty. The history records which checks were observed, user-reported or unresolved. This gives the user and a future technician a common account of the session.

A general-purpose AI assistant may interpret an image, search documents or talk through a task. Fixora AI's proposed product differentiators are a reviewed model allowlist, versioned procedures, enforced step transitions, and a device history across sessions. Whether these choices improve success, safety or cost is an evaluation question. [Evaluation design and baseline](AI_EVALUATION.md#comparison-with-general-purpose-ai-platforms)

## Research potential

Study whether combining visual, acoustic and sensor evidence improves diagnosis over each modality alone. Evaluate calibrated abstention under poor lighting, occlusion, background noise and unfamiliar variants. Test whether graph-retrieved evidence improves root cause explanations and whether guided verification reduces false advancement. A separate, licensed or consented research corpus and held-out device splits are prerequisites for these studies.

## Commercial potential

Possible offerings include a consumer maintenance subscription, technician intake and triage tools, and helpdesk or device-manufacturer integrations. Later opportunities include supported-device maintenance plans, parts referrals and fleet analytics. Viability depends on manual distribution rights, referral quality, inference cost per session, repeat usage and measured improvements in resolution or time to handoff.

## Limitations

Product coverage depends on reviewed manuals and procedures for exact models and variants. Network interruptions, lighting, camera placement, noise and language support affect what can be observed. Camera-based evidence can support visible checks. Electrical and mechanical safety requires appropriate inspection and qualified judgment. The pilot supports English guidance and a small allowlist. Tamil and Sinhala require localized procedure review and evaluation. [Pilot scope](MVP_SCOPE.md) · [Repair boundaries](SAFETY_AND_PRIVACY.md)
