# MVP scope

## First functional release

The MVP is an English-language web experience. A device owner registers an account and a supported device, consents to live processing, and receives two-way voice guidance with visible text. The client displays component highlights when localization is reliable. A structured workflow provides one approved, cited step at a time. It records observable evidence, user reports and unresolved steps and saves a final summary in the device passport.

Safety verification in this release means checking procedure eligibility, hazards, required preconditions and the quality of observable evidence. The camera cannot certify electrical or mechanical safety.

## Initial allowlist

These are proposed task families. Approve exact makes, models, variants, manual revisions and task versions before enabling a session. Start with one reviewed model per family. Expand only after pilot evaluation and documented approval.

| Device family | Eligible task | Observable outcome | Refer or stop when |
| --- | --- | --- | --- |
| External computer monitor | Identify the active input through the external on-screen display and match it to a known connected source, where the manual supports this task. | Readable input label or visible image restoration. Record a user report separately when the image is unclear. | Device identity is unclear, opening the housing or handling mains wiring is requested, damage is apparent, or the approved workflow is exhausted. |
| Desktop printer | Identify a paper-empty indication and reload or align paper in a user-accessible input tray under the approved manual's conditions. | Visible tray alignment or supported ready status. | Access requires reaching inside the printer, the task involves a jam beyond the input tray, a hot or moving part is accessible, or a hazard is suspected. |

The allowlist excludes disassembly, mains and internal electrical work, gas and refrigerant systems, internal batteries, bypassing interlocks, and work requiring specialist tools or inspection. A referral is a stop message and guidance to contact the manufacturer or a qualified repair professional. Marketplace referrals and evidence sharing are later features.

## Session flow

1. Register or sign in, select a verified model match and record the device in the passport.
2. Choose a supported symptom and grant camera and microphone access after seeing the processing notice. Raw media is ephemeral in the pilot. The user may mute, disable video or end the session.
3. Retrieve the current approved manual and validate procedure eligibility. Ask for clarifying evidence or stop when a match is unavailable.
4. Show and speak approved step text with its manual citation. Highlight only an identified component on a matching, current view.
5. Observe and evaluate each required result. Retry with better framing, pause or escalate when evidence or safety rules require it. Advance only when the step's approved evidence criteria are met.
6. Record visible verification, user-reported outcomes and unresolved items separately. Save the final summary, including the observed symptom, steps attempted, citations, disposition and any referral advice.

## MVP acceptance

The approved device and task combinations must pass scripted end-to-end tests covering successful completion, missing or conflicting evidence, denied permissions, connection loss, hazards and unsupported requests. Owner isolation, media shutdown, deletion and incident disable controls must be exercised before a public pilot. Show a clear paused state when live media is lost, and require reauthorization and fresh evidence before resuming. Use only approved sources and policy-validated steps. Measure the proposed latency target and complete the safety and quality gates before release. [Requirements and acceptance criteria](SRS.md) · [Evaluation gates](AI_EVALUATION.md#release-gates)

## Deferred scope

Native apps, Tamil and Sinhala guidance, broader diagnoses, acoustic or sensor fingerprints, AR, digital twins, simulation, graph reasoning, marketplace and parts integrations, repair-versus-replacement estimates, IoT predictive maintenance and training on repair outcomes are later work. Evaluate each against its own quality, safety and privacy criteria.
