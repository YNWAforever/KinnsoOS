# Real traveller learning pilot design

**Status:** proposed for owner review
**Date:** 2026-12-16
**Depends on:** [Controlled production traveller pilot design](2026-12-15-controlled-production-pilot-design.md), the [controlled traveller pilot runbook](../../operations/controlled-traveller-pilot-runbook.md), and the completed hosted rehearsal recorded privately for merged revision `596a583753e79a39cf176f27e059910ad4e79a7f`

## 1. Intent

Move the tested traveller journey from disposable-account rehearsal to a small, facilitated pilot with real invited travellers. Learn which step helps people plan and return to Journeys, where they need assistance, and which single product improvement should come next.

The observed journey is:

```text
Reviewed place or travel answer
  → Plan with Studio
  → device draft or saved account trip
  → reopened trip
  → matching creator guide
  → return visit or optional request-only booking interest
```

This is an evidence-gathering phase. It uses the existing application and pilot registry. It does not add a product feature, change the candidate revision, or activate v2 journey measurement.

## 2. Starting point

- Production and merged `main` serve `596a583753e79a39cf176f27e059910ad4e79a7f`.
- The hosted migration ledger includes the traveller lifecycle, reviewed city mappings, and snapshot compatibility migration. The ledger was at 321 versions after the rehearsal.
- The completed hosted rehearsal used disposable accounts only. It verified protected enrollment, signed-out and outsider denial, nonpilot-city denial, both language paths, device and account recovery, pause, withdrawal, replacement, running-state withdrawal denial, completion, and zero journey-flow events.
- Production has no designated real run and no production pilot binding. The closed production verifier passed all 11 checks at Task 6 close.
- The protected preview alias has been returned to a closed configuration. Disposable accounts are disabled and their sessions were removed. The rehearsal registry record and saved test trips remain for audit.
- The seven real-run manual checks still need real evidence. Rehearsal recorded them as `not_run`.
- Kinnso.ai and Remix remain live. SEO migration, payments, paid scans, automatic publishing, and booking automation remain on hold.
- Real enrollment inputs belong to the owner and privacy and support roles. They are listed in Section 10 and are not present in the repository.

## 3. Goals

1. Enroll four to six real required travellers, with explicit English and Hong Kong Traditional Chinese participation, while production remains closed.
2. Activate production only for the designated real run after it is running with an eligible consenting cohort and current pre-session evidence.
3. Observe first use and a return visit within an approved, bounded calendar window.
4. Produce an aggregate readout that identifies the first repeated blocker or shows that the loop is working with limited help.
5. Complete the seven manual checks with current evidence before moving the real run to `completed`.
6. Leave ordinary trips, drafts, bookmarks, requests, and non-pilot features usable throughout pause, withdrawal, completion, or shutdown.

## 4. Non-goals

- No new runtime feature, schema migration, application deployment, or public route family as part of the learning phase.
- No v2 consent grants, journey-flow events, behavioral attribution, or conversion-rate claim.
- No public launch, search-engine migration, broad creator recruitment, payments, paid AI scans, automatic publishing, or automatic booking.
- No expansion beyond Hong Kong `Q8646` and Singapore `Q334`.
- No product implementation from the readout until the owner reviews the evidence and approves a separate improvement.

## 5. Constraints and stop conditions

- `KINNSO_JOURNEY_FLOW_ENABLED=false` and `KINNSO_TRIP_INTENT_PUBLIC_ENABLED` absent or false throughout.
- Booking stays request-only. Submitting a request is optional and traveller-initiated.
- Only four to six invited required travellers participate in the starting cohort. Ask each person their language and do not infer it.
- Invitations, participant details, private observations, names, contact details, credentials, and raw trip text stay in approved private channels and excluded records. Never place them in Git, source archives, or chat.
- Keep the candidate at `596a583753e79a39cf176f27e059910ad4e79a7f` unless a reviewed change is separately approved. A revised candidate needs its own validation and matching rehearsal evidence before real enrollment.
- Pause the run immediately for suspected access, privacy, tracking, wrong-guide, recovery, or service failure. Containment does not wait for approval.
- Stage approvals remain separate for real-run creation and configuration, real invitations and enrollment access, replacement access, production activation, production shutdown and configuration removal, and post-activation deployment changes.
- Complete the real run only with four to six eligible required travellers and current passing evidence for all seven manual checks. Missing evidence is reported as missing, never inferred as passing.

## 6. Approaches considered

| Approach | What it would produce | Tradeoff |
| --- | --- | --- |
| **Evidence-led guided real pilot** | Direct observation of real first use and return behavior using the tested candidate and existing manual evidence | Requires owner-supplied cohort, notices, named roles, and facilitation during enrollment and the observation window |
| Operational hardening sprint first | Additional accessibility, support, and recovery exercises before inviting real people | Some exercises are required for real-run completion anyway. Doing only this delays learning from actual travellers |
| Engagement build first | New return reminders, recommendations, creator campaigns, or v2 measurement | Builds more surface before knowing which friction or demand signal matters |

**Selected approach:** evidence-led guided real pilot. It creates the evidence needed to choose the next build while preserving the privacy and operational boundaries already approved.

## 7. Operating model

### 7.1 Ownership

References for the people below are recorded privately. One person may hold more than one role, but every responsibility has a named reference before enrollment.

| Responsibility | Accountable work |
| --- | --- |
| Owner sponsor | Supplies the approved cohort and enrollment window, records stage approvals, and chooses the next action after the readout |
| Pilot coordinator or facilitator | Delivers the approved private introduction and return check, records only observable aggregate evidence, and documents help offered |
| Support owner | Operates the approved private support channel, triages participant questions, and coordinates pause or recovery |
| Privacy owner | Approves the current notices and retention and redaction rules, checks the aggregate readout for disclosure risk, and handles privacy questions |
| Alert owner | Receives and responds to service or safety alerts during the live window |
| Operations operator | Performs authorized Operations registry actions, records evidence references, runs daily controls, and applies infrastructure changes only under the matching approval |
| Current request-inbox handler | Confirms the ordinary request-only destination is monitored during the window and handles any request a traveller chooses to submit |

The facilitator does not claim invitations, accept notices, activate participants, or submit booking requests on a traveller's behalf.

### 7.2 Cohort, cities, languages, and timing

- Invite four to six required travellers. Plan for six approved invitations, including one person who knowingly agrees to serve as the approved pre-session withdrawal check. Five active consenting travellers before that check is the minimum that can leave four eligible. The authoritative registry still sets the eligible count.
- Hong Kong `Q8646` and Singapore `Q334` are the only pilot cities. Both English and Hong Kong Traditional Chinese paths must be represented by consenting participants.
- The planned observation window is **seven days from the first facilitated live traveller session after Gate C passes**. Schedule the facilitated return check two to seven days after each traveller's first session, inside that window where possible.
- The owner may approve one extension to no later than day 14 from the first live session when scheduling, support, or return evidence is incomplete. Record the revised end privately and in the readout. No automatic rolling extension applies.
- If sufficient evidence is still unavailable at the approved end, close the observation as inconclusive or incomplete and report the gap.
- The calendar dates and specific session arrangements are private execution details. They do not alter the product or source candidate.

### 7.3 Evidence definitions

- **Observation clock.** The seven-day clock starts at the first facilitated introduction after Gate C passes. Required pre-session authenticated and recovery checks are preparation exposure, not first-use observation. Record that exposure privately so the readout can distinguish travellers who already saw the flow during readiness. Their later facilitation still observes later tasks, return behavior and any repeated difficulty.
- **Return visit.** A traveller returns on a later calendar day within the approved window and opens the site through any ordinary route. Reopening a saved trip alone is recorded as a reopened trip and a return visit.
- **Useful second session.** In addition to returning, the traveller takes a meaningful action with their saved planning content or starts another plan. Examples include reopening a saved trip and inspecting or opening its matching guide, editing or continuing the trip, or planning from another entry. Merely opening the site or an acknowledgement does not qualify. Do not require a booking request.
- **Material assistance.** A recorded material assistance event occurs when a traveller says they cannot continue, abandons the step because they cannot find the next action, or needs the facilitator to supply more than a minimal hint, such as pointing out or performing the next step. A small hint is recorded as help, and whether the traveller then continues unaided is recorded separately.
- **Same obstacle.** The facilitator records the journey step and a short non-identifying cause category for each material blocker, such as unclear context, unclear action, save or import error, recovery failure, guide relevance or language, or unclear guide action. The same step with different causes is two single observations, not a repeated obstacle. The first repeated product blocker needs the same step and cause for at least two travellers. The privacy owner reviews the final category descriptions for disclosure risk.

## 8. Pilot lifecycle and gates

### 8.1 Gate A: Readiness before a real run exists

The coordinator assembles the private pilot pack with:

- approved cohort references and each person's chosen language;
- at least five approved candidates, including one who knowingly agrees to the pre-session withdrawal check, with six recommended;
- current approved participation and privacy notices and their versions and SHA-256 digests;
- coordinator, support, privacy, and alert owner references;
- approved protected-preview access policy, individually authorized accounts, and window;
- private invitation and support channels;
- confirmation of the current request-only inbox handler and its monitoring arrangement during the window;
- assigned owners for all seven manual checks;
- planned seven-day observation window and return-check method;
- fresh verified backup under the approved backup policy and a recorded restore reference;
- confirmation that production is still closed, v2 tracking is off, the reviewed city mappings and guides are still eligible, and no real or other live run already occupies the active registry slot.

A missing required input stops real-run creation. The operator records readiness privately and requests explicit approval covering real-run creation and configuration.

### 8.2 Gate B: Create the real run and enroll while production stays closed

After approval, the Operations operator uses the existing protected preview and hosted Supabase project to:

1. Create one `real` traveller run for candidate `596a583753e79a39cf176f27e059910ad4e79a7f`, production environment origin, and a private run name. Reference the completed matching rehearsal.
2. Configure the approved notice versions and digests, owner and channel references. Configure no content-consent fields and add no creator or merchant slots.
3. Add four to six required traveller slots using private references. For the planned pre-session withdrawal, recruit at least five and preferably six approved candidates so the withdrawal leaves four or more eligible. Move the run from `draft` to `recruiting`.
4. After separate invitation approval, issue expiring single-use invitations and deliver them only through the private channel.
5. Each traveller follows the protected enrollment page, signs in with their own account, claims their invitation, reviews the supplied notices, and accepts them only if they agree.
6. Operations confirms account linkage and consent and activates the eligible slots. Never claim or consent on a traveller's behalf.
7. Confirm the authoritative recruiting cohort check. Move the run to `running` only with four to six active, consenting, required travellers.

Production remains closed throughout Gate B. No replacement slot is created preemptively. A replacement follows the approved withdrawal and replacement procedure under separate approval.

### 8.3 Gate C: Activate the production pilot for the designated run

Request explicit production activation approval after the run is `running` and immediately before the change. Re-run read-only cohort, guide, mapping, and tracking checks.

Apply the controlled pilot configuration from the approved design and runbook:

| Setting | Pilot value |
| --- | --- |
| `KINNSO_TRAVELLER_PILOT_RUN_ID` | Designated real run UUID |
| `KINNSO_TRAVELLER_PILOT_CITY_IDS` | `Q8646,Q334` |
| `KINNSO_TRIP_INTENT_LOOP_ENABLED` | `true` |
| `KINNSO_TRIP_GUIDE_MATCHING_ENABLED` | `true` |
| `KINNSO_ENABLED_CAPABILITIES` | Existing unrelated production capabilities plus `pilot` |
| `KINNSO_JOURNEY_FLOW_ENABLED` | `false` |
| `KINNSO_TRIP_INTENT_PUBLIC_ENABLED` | Absent or false |

Deploy the same reviewed revision with production environment configuration. Do not change source code. Verify the configured pilot with the production boundary verifier, then complete the runbook's authenticated and manual pre-session gates using the real designated run and approved accounts.

Pre-session gates include outsider denial, nonpilot-city denial with the same eligible traveller, pause and recovery checks, the approved voluntary withdrawal check, eligible English and Hong Kong Traditional Chinese real paths, request-form reachability when offered, and zero tracking writes. Any applicable missing or failed gate blocks the first live session.

The rehearsal does not replace these real-run checks. Pre-session activities that already expose approved participants to the flow are recorded as preparation exposure under Section 7.3. If the voluntary withdrawal leaves fewer than four eligible travellers, pause and use the separately approved replacement procedure before resuming.

### 8.4 Gate D: Guided observation

The facilitator uses the approved private session guide for one introduction and a return check. The introduction asks the traveller to start from an approved place or answer in their requested language and use the ordinary interface. The facilitator records where help was offered and whether the traveller recovered without it.

During the approved window:

- Check Operations health, access, invitations, sessions, recovery, and support every live day.
- Record observations as group totals in the private readout. Use the number who reached a step as the denominator and distinguish `NOT_OBSERVED` or skipped optional steps from failure.
- Keep help prompts as findings about usability.
- Log a suspected safety, access, tracking, recovery, or guide-quality issue immediately and pause if any stop condition applies.
- A withdrawal is recorded through the registry. Ordinary account and device data stays available. If eligibility falls below four, pause and request separate replacement approval before issuing a new invitation.
- A return check is offered according to the traveller's consent and preferred private channel. It asks what they used again, what they remembered, whether a saved trip or guide helped, and what they would expect next. The facilitator records whether the traveller took a meaningful second action using Section 7.3. The return check does not prompt them to submit a booking request.

The final essential observation is whether a traveller chose to return for a useful second session. Booking request and contact are optional signals and may remain absent even when the planning loop is useful. If a traveller chooses to submit a request, the ordinary product route receives it and the confirmed current inbox handler monitors it without the facilitator asking for the request content. The pilot adds no response-time promise or automated booking.

### 8.5 Gate E: Manual checks, completion, and readout

The seven existing traveller manual checks are:

| Check code | Evidence expected before `pass` |
| --- | --- |
| `alert_owner` | Alert owner readiness review with current evidence |
| `nvda` | NVDA screen-reader review with current evidence |
| `physical_android` | Physical Android device review with current evidence |
| `physical_ios` | Physical iOS device review with current evidence |
| `privacy_support` | Privacy and support readiness review with current evidence |
| `traveller_usability` | Traveller usability review of the real path with current evidence |
| `voiceover` | VoiceOver screen-reader review with current evidence |

While the designated real run is `running`, attach an opaque evidence reference for that specific check before recording its result, then record `pass` using the same evidence reference and a current non-identifying observed summary. Refresh and confirm the stored result. Rehearsal results do not count.

The manual accessibility, device, privacy, support, and alert reviews are internal verification work assigned to named reviewers. They do not require cohort travellers to own particular devices or disclose accessibility needs. Reviewers may use approved staff or reviewer accounts or consented volunteer accounts where pilot access is required. Never add an extra unapproved participant slot to obtain access. `traveller_usability` uses the real-path observed evidence. Each review records the city, language, applicable device or tool, and path exercised in its private evidence reference.

Current means recorded for the designated real run while it is `running`, after production activation and against the same application revision and configuration. A pause by itself does not erase already current evidence. A replacement does not invalidate an applicable review of unchanged behavior. Any later approved change affecting a reviewed path or configuration requires that check to be performed again. Complete the real run only when four to six eligible required travellers remain and all seven checks currently pass. If a check fails or evidence is missing, record the gap and choose an honest outcome such as pause, cancellation, or incomplete observation under the runbook. Do not record a passing check from an untested inference.

Capture the aggregate readout before discussing product changes. Avoid single-person cells that identify or can be subtracted to identify someone. The privacy owner reviews disclosure risk and any suppression or combining.

### 8.6 Gate F: Close configuration and choose the next action

After the observation ends and the readout is captured, obtain explicit approval for production shutdown and configuration removal. Remove the real-run binding and pilot capability, restore unrelated pre-pilot settings, redeploy the same revision, and verify the closed production boundary, unchanged sitemap and robots, live legacy sites, and zero tracking delta. Preserve saved trips, drafts, bookmarks, requests, and registry history.

If completion was already recorded, pilot access is closed by registry status. Configuration removal is still an approved operational cleanup step.

The owner reviews the aggregate readout and selects one next action using Section 9. That action becomes a separate design and release if it changes product behavior.

## 9. Evidence and decision rules

### 9.1 Evidence model

The primary learning evidence is the private manual readout. Existing privacy-preserving aggregate counters may continue under their current preference, but they are not linked to the pilot cohort and cannot substitute for observed evidence.

Keep these facts separate:

- reached Studio;
- device draft saved;
- account import confirmed;
- trip reopened from a receipt, device draft, or My trips;
- matching guide opened;
- guide reported useful or actionable;
- request form reached when the opened eligible guide offers one;
- genuine request submitted by the traveller's choice;
- return visit, recorded separately from whether the traveller took a meaningful second action that makes the session useful.

For each step record the denominator, count observed, assistance needed, recovery without help, skipped optional steps, and unavailable evidence. Also record wrong-language or wrong-city suggestions, access failures, recovery failures, support response, and any incidents.

Tracking evidence must show the v2 endpoint rejected consent without a cookie, journey-flow returned `404`, the configured journey-flow flag was false, and journey-flow event count delta was zero. A non-zero delta or successful v2 grant is a stop condition.

### 9.2 From observations to a decision

With four to six participants the evidence is directional. Report observed totals and specific friction patterns, without confidence claims, conversion rates, revenue impact, or attribution.

Apply these rules in order:

1. Any unresolved safety, privacy, unauthorized-access, unintended-tracking, or data-loss issue receives priority regardless of how many people encountered it. Keep the pilot paused until contained and reviewed.
2. A **first repeated product blocker** is the earliest journey step where the same recorded obstacle caused a stop or material assistance for at least two travellers. If more than one qualifies, choose the earliest step that blocks progress to later steps. A severe single-person guide or privacy defect still follows rule 1.
3. If no step meets rule 2, use the overall totals, recovered-without-help observations, and return behavior to choose between continuing the invite-only pilot or preparing a separate measured release.
4. If missing evidence prevents a reliable choice, report the pilot as inconclusive and do not present a feature as validated.

| Evidence pattern | Recommended next action |
| --- | --- |
| Repeated friction reaching Studio or preserving the selected place, answer, or question | Improve entry-to-Studio clarity or context handling before adding features |
| Repeated friction at draft save, account import, or reopening a trip | Improve the Studio-to-trip and recovery handoff first |
| Trips save and reopen, but matching guides are missing, irrelevant, or in the wrong language | Review guide coverage or mapping through a separate content and product change |
| Useful guide opens, but travellers hesitate at the request step | Improve explanation and handoff while keeping booking request-only |
| The loop works with limited help and repeated return is credible across the cohort | Continue the invite-only pilot or prepare a separate measured expansion proposal |

## 10. Owner inputs required before Gate A can pass

The following are deliberately not committed:

1. Approved cohort of four to six real travellers, including at least five and preferably six candidates with one knowingly available for the pre-session withdrawal check, their chosen languages, and private contact references delivered through the approved private channel.
2. Current approved participation and privacy notice text, version identifiers, and SHA-256 digests.
3. Named coordinator, support, privacy, and alert owners with private references.
4. Approved protected enrollment access policy, individually authorized accounts, and access window.
5. Private invitation delivery channel and support channel.
6. Named reviewers or arrangements for the seven manual checks and confirmation that the current request-only inbox is monitored during the window.
7. Separate stage approval references when Gate B, C, replacement, or F is requested.

## 11. Failure handling and authority

| Event | Required response |
| --- | --- |
| Missing owner input, notice, owner reference, backup evidence, or pre-session gate | Keep enrollment or sessions stopped and record the gap |
| Unauthorized access or pilot controls, wrong-language or wrong-city matching | Pause immediately and investigate before any resume approval |
| Suspected v2 tracking or non-zero event delta | Confirm flags and row counts, pause immediately, notify privacy and alert owners |
| Participant withdraws | Record withdrawal through registry and preserve ordinary data. Below four eligible, pause and seek replacement approval |
| Device or saved-trip recovery fails | Pause if it affects pilot use or indicates data loss, preserve evidence, and recover ordinary account behavior |
| Service instability or support issue | Pause if it prevents safe participation and reschedule only after recovery is explained and checked |
| Participant asks to stop | Respect withdrawal and ordinary privacy choices. Do not pressure continuation or request submission |
| Post-activation bug fix or application rollback | Pause immediately if needed for containment, then obtain explicit approval before any production deployment or rollback change |

The operator may pause immediately. Resuming after a pause requires the current runbook readiness checks and the appropriate approval. Shutdown, configuration removal, replacements, and production changes use separate approvals.

## 12. Delivery scope

The implementation plan contains operational execution and one documentation alignment task. No runtime code or schema change is planned.

- Align the public operating runbook with the seven-day default window, single approved extension to day 14, and the decision rules in this design.
- Prepare the private records and readiness pack from the existing ignored production record, facilitator materials, and observation readout.
- Execute Gates A through F only as their approvals and owner inputs become available.

The software deliverable remains the already-deployed revision `596a583753e79a39cf176f27e059910ad4e79a7f`. Execution results and private references live only in the approved private location, outside Git and source archives.
