# Real Traveller Learning Pilot Implementation Plan

**Status:** approved by the owner

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run a seven-day evidence-led pilot with four to six real invited travellers on the deployed Journeys release, identify the first repeated blocker, and choose the next product action without enabling v2 tracking.

**Architecture:** Use the existing protected-preview enrollment surface, traveller Operations registry, reviewed Hong Kong and Singapore mappings, guide matching, and private facilitator records. Align the public runbook first. Then execute readiness, enrollment, activation, observation, completion, and shutdown only under their separate owner approvals. No new application code, database migration, or runtime feature is planned.

**Tech Stack:** Existing Next.js Journeys app on Vercel, hosted Supabase Operations and participant APIs, Python production boundary verifiers, Markdown operating records, and approved private facilitator materials.

**Spec:** [Real traveller learning pilot design](../specs/2026-12-16-real-traveller-learning-pilot-design.md)

## Global Constraints

- Candidate stays `596a583753e79a39cf176f27e059910ad4e79a7f` unless a separate reviewed change and matching validation are authorized.
- Pilot cities are Hong Kong `Q8646` and Singapore `Q334`. Invite four to six required travellers. Plan at least five, preferably six, approved candidates so the voluntary pre-session withdrawal leaves four or more eligible.
- Ask each traveller their language. Both English and Hong Kong Traditional Chinese paths must be represented.
- Keep `KINNSO_JOURNEY_FLOW_ENABLED=false`, keep `KINNSO_TRIP_INTENT_PUBLIC_ENABLED` absent or false, and never grant v2 consent.
- Keep Kinnso.ai and Remix live. Keep SEO migration, payments, paid scans, automatic publishing, and booking automation on hold. Booking remains request-only.
- Never put participant names, emails, invitation codes, private notes, raw trip text, screenshots, credentials, raw observations, or individual histories in Git, source archives, or chat.
- Pause immediately for suspected access, privacy, tracking, recovery, guide-quality, or service failure. Resuming, replacements, production activation, shutdown, and post-activation deployment changes each need the applicable approval.
- Complete the real run only with four to six eligible required travellers and all seven manual checks currently passing with evidence. Missing evidence never becomes a pass.
- The observation window is seven days from the first facilitated live session after production activation and pre-session gates. At most one owner-approved extension may move the end to day 14.

## Review Focus

The execution checks must catch these failure modes first:

1. A missing notice, owner reference, access policy, backup, or request-inbox confirmation must stop real-run creation rather than produce a partial enrollment.
2. Private identifiers or single-person outcome cells must not enter committed documents, the aggregate readout, or chat.
3. The production pilot must stay closed until the real run is `running` with four to six eligible consenting travellers and a separate activation approval.
4. A voluntary withdrawal or replacement must not reduce the cohort below four unnoticed, reactivate a withdrawn slot, alter the original acceptance start, or block ordinary data recovery.
5. A pause, withdrawal, replacement, short timeline, or failed manual check must produce an honest incomplete outcome instead of a completed run.
6. Any successful v2 consent, non-zero journey-flow delta, wrong guide, or unauthorized access must trigger immediate pause and containment.

## File and Record Map

| Artifact | Responsibility |
| --- | --- |
| `docs/operations/controlled-traveller-pilot-runbook.md` | Public operating procedure. Align its default observation cadence and link the learning-pilot definitions and decision rules. |
| Existing ignored controlled-traveller production record | Private real-run bindings, approvals, backups, registry checks, manual evidence references, incidents, shutdown and outcome. Never commit or package. |
| Existing ignored facilitator session guide | Private introduction and return-check prompts. Use only with approved consent and private channel. |
| Existing ignored group observation readout | Aggregate group totals, definitions applied, assistance and recovery findings, disclosure review, first repeated blocker and recommendation. Update its window headings before use. Never commit or package. |

No runtime or test source files change in this plan. The candidate artifact was verified during Task 6 and remains the deployed revision.

---

### Task 1: Align the public runbook with the learning-pilot cadence

**Files:**
- Modify: `docs/operations/controlled-traveller-pilot-runbook.md`
- Reference: `docs/superpowers/specs/2026-12-16-real-traveller-learning-pilot-design.md`

**Interfaces:**
- Consumes: Existing Sections 7, 9, 10 and 11 of the runbook.
- Produces: One public operating description of the seven-day default, approved day-14 extension, observation clock, return and useful-session definitions, material-assistance rule, manual-check currency, and decision rules. It keeps private values as named placeholders.

- [ ] **Step 1: Add the cadence and definitions without changing release mechanics**

In Section 7 replace the unconditional fourteen-day target with the seven-day default from the first facilitated live session after pre-session gates. State the one-time approved extension to day 14, the treatment of pre-session activity as preparation exposure, and the private recording of actual dates. Add concise definitions for return visit, useful second session, material assistance, and same obstacle from design Section 7.3. Reference the new design for rationale.

In Section 9 state that accessibility, device, privacy, support and alert reviews are internal reviewer work and do not require cohort travellers to disclose device ownership or accessibility needs. State when evidence is current, what invalidates it, and that `traveller_usability` uses observed real-path evidence.

In Section 11 add the ordered decision rules from design Section 9.2 and retain the existing pattern table. Add confirmation of the current request-only inbox handler to enrollment readiness. Do not put actual names, dates, account IDs, run IDs, notices, invite codes or observations in the public file.

- [ ] **Step 2: Check the public document for contradictory timing and private values**

Run from the repository root:

```powershell
rg -n "target window is fourteen days|fourteen-day window|seven days|day 14|same obstacle|useful second session|request-only inbox" docs/operations/controlled-traveller-pilot-runbook.md docs/superpowers/specs/2026-12-16-real-traveller-learning-pilot-design.md
git diff --check
```

Expected: The runbook states a seven-day default with an approved extension up to day 14. The design and runbook agree. No raw UUIDs, email addresses, notice digests, invitation codes, private dates, or personal names were added outside existing known public catalogue identifiers. `git diff --check` exits `0`.

- [ ] **Step 3: Commit the documentation only**

```powershell
git add -- docs/operations/controlled-traveller-pilot-runbook.md docs/superpowers/specs/2026-12-16-real-traveller-learning-pilot-design.md docs/superpowers/plans/2026-12-16-real-traveller-learning-pilot.md
git diff --cached --name-only
git commit -m "plan evidence-led real traveller learning pilot"
```

Expected: Only the plan, design and aligned public runbook are staged and committed. Publication to a remote branch or pull request is a separate approval.

---

### Task 2: Verify the frozen candidate and complete the private readiness pack

**Files:**
- Modify privately: existing ignored production record and private readiness checklist.
- Modify privately: existing ignored group observation readout headings for the approved window start and end.

**Interfaces:**
- Consumes: Owner inputs in design Section 10, Task 6 private release and aggregate evidence, and the runbook readiness sections.
- Produces: A private Gate A record with every input present or a concrete stop. No hosted write occurs.

- [ ] **Step 1: Verify the closed production baseline**

Run the existing closed release checks for the frozen candidate:

```powershell
python scripts/verify-journeys-production.py --expected-sha 596a583753e79a39cf176f27e059910ad4e79a7f
python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state closed
```

Expected: Both exit `0` with `PASS`. Save the JSON results privately. Confirm sitemap and robots hashes match the recorded baseline, both legacy sites return `200`, v2 consent is denied without a cookie, journey-flow is `404`, and the journey event count is unchanged.

- [ ] **Step 2: Reconcile the registry and recovery baseline read-only**

Using the authorized operator connection, record privately:

```sql
select
  (select count(*) from kinnso_internal.pilot_runs) as all_runs,
  (select count(*) from kinnso_internal.pilot_runs
    where data_classification = 'real') as real_runs,
  (select count(*) from kinnso_internal.pilot_runs
    where status in ('recruiting','running','paused')) as occupied_live_slots,
  (select count(*) from kinnso_internal.pilot_runs
    where status = 'completed' and data_classification <> 'real'
      and candidate_release_sha = '596a583753e79a39cf176f27e059910ad4e79a7f') as matching_rehearsals,
  (select count(*) from kinnso_internal.journey_flow_events) as events;
```

Expected before Gate B: `real_runs=0`, `occupied_live_slots=0`, `matching_rehearsals>=1`, and `events` matches the recorded baseline. Record the rehearsal opaque reference privately. Confirm reviewed Hong Kong and Singapore destination mappings, both eligible reviewed guides, and both active reviewed public places still satisfy the release inventory. A missing guide or ambiguity stops the plan pending review.

- [ ] **Step 3: Complete the private Gate A inputs**

Record each design Section 10 input as present with a private reference or `MISSING`:

- approved cohort of four to six with at least five and preferably six candidates, one knowingly available for the voluntary pre-session withdrawal, and each chosen language;
- current approved participation and privacy notice versions and SHA-256 digests;
- named coordinator, support, privacy, alert and current request-inbox responsibilities;
- approved individually authorized preview access policy and access window;
- private invitation and support channels;
- named reviewers or arrangements for all seven manual checks;
- planned first session window approach, seven-day end rule and day-2-to-7 return-check method;
- fresh backup under the approved private backup policy and a verified restore reference;
- production closed, v2 off, candidate and rehearsal matched.

Do not copy real names, emails, codes or notice text into Git or chat. If any item is missing, leave Gate A open and stop. Request explicit approval for real-run creation and configuration only when the pack is complete.

---

### Task 3: Create and configure the real run while production stays closed

**Files:**
- Modify privately: production record with Gate B approval, real run reference, config timestamps and snapshot verification.

**Interfaces:**
- Consumes: Approved Gate A pack and explicit real-run creation/configuration approval.
- Produces: One configured `draft` real traveller run bound to candidate `596a583753e79a39cf176f27e059910ad4e79a7f` on hosted Supabase. Production remains closed.

- [ ] **Step 1: Confirm approval and prepare the protected enrollment preview**

Record the approval reference and time privately. Recheck no other recruiting, running or paused run exists. On the protected `kinnso-os` preview alias, apply a closed, no-run-ID build of the same candidate with protected enrollment settings: `KINNSO_ENVIRONMENT=preview`, same hosted Supabase origin and publishable backend key, `KINNSO_SITE_URL` equal to the protected origin, capabilities including `ops` and `pilot`, journey loop and guide matching as required for enrollment, `KINNSO_JOURNEY_FLOW_ENABLED=false`, public intent false, and no traveller run ID or city list yet. Keep deployment protection enabled and do not use the secret service-role key in a public browser.

Verify the preview still redirects unapproved visitors and that its pages, sign-in, same-origin callback and APIs are reachable only through the approved access. Do not print or persist bypass secrets in tracked files.

- [ ] **Step 2: Create and configure the designated real run**

As an authorized Operations admin, use `createRun` with `runType=traveller`, `dataClassification=real`, the private run name, candidate SHA, and environment origin `https://kinnso-os.vercel.app`. Then configure the run with the current approved participation/privacy versions and digests, owner and channel references, and `syntheticRehearsalRunId` set only to the verified completed matching rehearsal reference. Omit content-consent fields.

Expected Operations snapshot: run type `traveller`, status `draft`, data classification `real`, exact candidate and production origin, approved notices and owner references present, rehearsal reference accepted, empty participant list, no creator or merchant requirements, seven traveller manual checks `not_run`, no content intakes or collaboration. Programmatic entry or acceptance must still be denied because there are no slots and the run is not recruiting.

---

### Task 4: Invite and activate the approved cohort while production stays closed

**Files:**
- Modify privately: production record with invitation approval, aggregate slot states, acceptance-start timestamp, authoritative cohort result and screenshots-free access evidence references.

**Interfaces:**
- Consumes: Configured draft run, approved cohort and explicit invitation/enrollment approval.
- Produces: A `running` real run with four to six active consenting required travellers. Production still has no pilot binding.

- [ ] **Step 1: Add required slots and open recruiting**

Obtain and record the separate invitation approval. Add four to six required traveller slots through Operations using private display labels. Recruit at least five and preferably six for the planned withdrawal. Move `draft` to `recruiting`. Confirm the authoritative recruiting SQL gate and readiness from the runbook before issuing any code. Record the original acceptance-start timestamp privately.

- [ ] **Step 2: Enroll each traveller through their own account**

Issue one expiring single-use invitation per approved participant. Deliver each code and the protected enrollment address only through the approved private channel. Ask the traveller to sign in with their own eligible account, claim the invitation, compare the displayed participation and privacy notices with the approved versions and digests, and choose to accept or decline. Never claim or consent for them and never store codes or credentials in the record.

Operations refreshes and confirms `joined`, linkage and accepted consent before activating each slot. Record aggregate states only. If an invite expires or a traveller declines, stop and resolve through the approved process without fabricating consent.

- [ ] **Step 3: Verify the cohort and move to running**

Run the authoritative real-run eligibility query from the runbook while recruiting. Require four to six active, consenting, distinct, required travellers, all seven manual checks `not_run`, and no content intakes or collaboration. Move recruiting to `running`. Refresh and record status, acceptance start, count and readiness.

Check production still has no pilot configuration and the closed production verifier still passes. Do not start live sessions before production activation and Task 5 checks pass.

---

### Task 5: Activate production and pass all pre-session gates

**Files:**
- Modify privately: activation approval and time, production deployment reference, verifier JSON references, aggregate real-run gate results, approved evidence references and any blockers.

**Interfaces:**
- Consumes: Running real cohort, explicit production activation approval, current fresh backup evidence and frozen candidate.
- Produces: Production configured for the designated real run, verified closed to outsiders, with all applicable pre-session evidence current. Only then does the seven-day observation clock become eligible to start.

- [ ] **Step 1: Apply approved production pilot configuration and verify boundaries**

Recheck cohort, guides, mappings, tracking and backup evidence immediately before the change. Record explicit approval. Apply the seven settings in design Section 8.3 using normal Vercel production configuration and a deployment of the same revision. Preserve unrelated capabilities. Do not edit source code or database data.

Run:

```powershell
python scripts/verify-journeys-production.py --expected-sha 596a583753e79a39cf176f27e059910ad4e79a7f
python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state pilot
```

Expected: Both exit `0` with `PASS`. Save JSON privately. Signed-out shelf returns `401` with private no-store and cookie variance, public pages have no signed-out Plan-with-Studio actions, v2 consent is rejected without a cookie, journey-flow is `404`, event count delta is zero. Verify an outsider receives neither contextual pilot controls nor guide shelf.

- [ ] **Step 2: Complete authenticated, withdrawal and recovery gates using real accounts**

Follow runbook Section 6.4 using only individually approved accounts and approved private evidence channels. Confirm:

- the same eligible active traveller first passes an approved-city pilot check and then is denied a nonpilot city;
- the knowingly agreeing participant voluntarily withdraws through the ordinary action. Confirm withdrawn denial while the run remains running, non-reactivation and non-reuse, and that eligible accounts retain access. If eligible falls below four, pause and do not continue without approved replacement;
- a paused run denies pilot access while an already saved account trip and device draft reopen, then resume returns access to eligible participants;
- active English and Hong Kong Traditional Chinese travellers can reach their mapped entry, Plan with Studio context, device save and recovery, account import and reopening, matching guide and reachable request-only form if offered;
- prepared exposure is recorded as preparation exposure, and no automatic AI call or v2 tracking occurs.

Record pass, fail, blocked or applicable not-applicable separately. An offered but unreachable request form is a failure. Missing passing evidence blocks the first facilitated session. Pause if a boundary fails.

---

### Task 6: Run guided observation and daily controls

**Files:**
- Modify privately: facilitator observations, group totals, support and incident notes, daily control log and any extension approval.

**Interfaces:**
- Consumes: Verified configured production pilot, approved facilitator session guide and approved private channels.
- Produces: Group-level first-session and return-check observations with assistance and recovery facts for the approved window.

- [ ] **Step 1: Establish the approved observation window**

Begin the seven-day clock at the first facilitated introduction after Task 5 passes. Record the approved start and proposed end privately and in the private readout headings. Schedule each return check two to seven days after that traveller's first session. Do not count rehearsal or pre-session verification activity as first-use observation.

- [ ] **Step 2: Facilitate introduction and return checks**

Use the private facilitator guide. Ask each traveller to use the ordinary interface from their approved entry in their chosen language. Keep the screen under their control. Record only group-level observations using the definitions in design Section 7.3 and readout fields: reached Studio, device save, account import, reopened trip, guide opened, guide usefulness, offered request form reached, optional genuine request, return visit and useful second action. Record assistance, whether recovery was unaided, skipped optional steps and unavailable evidence. Do not record raw trip text, names or private notes in the aggregate readout.

If the traveller chooses to submit a request, record only that fact and confirm the current inbox handler monitors it. Do not request a submission or promise a new response time.

- [ ] **Step 3: Run daily controls and handle gaps**

Each live day check Operations health, access, invitations, recovery, support and incidents. Reconfirm v2 consent rejection, journey-flow rejection and event count delta zero using the authorized read-only aggregate. Confirm sitemap membership and robots unchanged only when checking release health, without performing SEO migration. Keep raw counts and control results private.

On withdrawal, wrong guide, access, privacy, tracking, recovery or service failure, pause immediately and record containment. Resolve with the responsible owner. Resume only after current checks and approval. If a return is pending at day seven, the owner may approve one extension with a new private end no later than day 14. Otherwise close the window and record incomplete evidence honestly.

---

### Task 7: Complete manual checks and capture the aggregate readout

**Files:**
- Modify privately: production record with manual evidence and completion or gap, observation readout with totals and privacy review.

**Interfaces:**
- Consumes: Real-run observations, internal reviewer results, seven manual-check records and optional extension window.
- Produces: Either an honestly completed real run or a recorded incomplete outcome, plus a disclosure-reviewed readout and recommended next action.

- [ ] **Step 1: Complete the seven manual reviews with current evidence**

Assign named internal reviewers for `alert_owner`, `nvda`, `physical_android`, `physical_ios`, `privacy_support`, `voiceover` and `traveller_usability`. Do not require cohort travellers to own devices or disclose accessibility needs. Record the city, language, device or tool and path exercised in each private evidence reference. `traveller_usability` uses observed real-path evidence.

For each completed review while the real run is running, first attach the opaque evidence reference through Operations using `addEvidenceReference` for that exact check, `entityType=manual`, run ID as both `runId` and `entityId`, no participant ID. Then use `setManualCheck` with `status=pass`, the same evidence reference and a current non-identifying observed summary. Refresh and confirm. Leave unperformed or failed checks unchanged and report the gap. Any later approved change affecting a reviewed path or configuration requires fresh evidence.

- [ ] **Step 2: Check completion or record the honest alternative**

Before completion repeat the authoritative `running` query and snapshot. Require four to six eligible active consenting required travellers, all seven checks `pass` with evidence, and no content intakes or collaboration. If all hold, use Operations to complete the run and record the timestamp. Confirm participant pilot access and matching now deny.

If any required count or check is missing, keep the run paused or cancel it through Operations and record the exact unmet gate and incomplete outcome. Never mark a check or run complete to close the pilot.

- [ ] **Step 3: Finalize the readout and decision**

Fill the existing private observation readout with overall group totals and denominators. Distinguish `NOT_OBSERVED` and skipped optional steps from failures. Record material assistance, unaided recovery, support response, wrong-guide or wrong-language findings and incident effects. Have the privacy owner review disclosure risk, suppress or combine singleton cells, and record that review. Capture the readout before product discussion.

Apply the ordered rules in design Section 9.2. Record first repeated blocker with the same step and cause for at least two travellers, or record that none qualified. Recommend one action from the evidence patterns. State that this is directional evidence from four to six people. Save the recommendation in the private record and present only non-identifying aggregates and the recommendation to the owner.

---

### Task 8: Remove pilot configuration and select the next product phase

**Files:**
- Modify privately: approval reference, shutdown time, final verifier outputs, baseline comparison, preserved-data checks and owner decision.

**Interfaces:**
- Consumes: Completed or incomplete real run, captured readout and explicit production shutdown/configuration-removal approval.
- Produces: Production returned to the closed pre-pilot state with preserved traveller data and one approved next action.

- [ ] **Step 1: Obtain approval and remove pilot configuration**

Record explicit owner approval and time. Remove `KINNSO_TRAVELLER_PILOT_RUN_ID`, `KINNSO_TRAVELLER_PILOT_CITY_IDS` and `pilot` from production capabilities. Set journey flow false and public intent absent or false. Restore unrelated pre-pilot loop, matching and capability values from the private baseline. Redeploy the same revision with the corrected production environment. Never reset, reseed or broadly clean shared data.

- [ ] **Step 2: Verify closed production and preservation**

Run:

```powershell
python scripts/verify-journeys-production.py --expected-sha 596a583753e79a39cf176f27e059910ad4e79a7f
python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state closed
```

Expected: Both exit `0` with `PASS`. Signed-out shelf returns `403`, no signed-out contextual Plan anchors exist, v2 consent is rejected without a cookie, journey-flow returns `404`, and event count delta remains zero. Sitemap and robots hashes match baseline, Kinnso.ai and Remix remain `200`, production source revision matches the candidate, and completed/incomplete real-run registry history remains. Confirm an ordinary saved trip still opens and existing bookmarks and request history remain available. Record outputs privately.

- [ ] **Step 3: Record the next action**

The owner reviews the disclosure-reviewed readout and selects one outcome: continue an invite-only pilot, fix the first repeated blocker, pause or redesign, or prepare a separate measured expansion proposal. Record the decision and rationale privately. If the decision requires product code, data, tracking, more cities, creator supply or integrations, create a new design and release with its own approval and tests. Do not include implementation in this plan.

## Self-Review

- Spec coverage: Tasks 1 through 8 cover runbook alignment, readiness inputs, protected enrollment, production activation, pre-session gates, seven-day observation, manual checks, aggregate readout, stop conditions, cleanup and next-action decision. No runtime feature from the spec's non-goals appears in this plan.
- Step check: Each step has an observable result. Operational actions that need owner inputs or approval explicitly stop. No placeholder asks an implementer to guess a setting or invent a pass.
- Interface check: Candidate SHA, cities, settings, seven check codes, readout fields and status values match the design, existing runbook and current pilot contract. The order is runbook alignment, readiness, draft run, enrolled running cohort, configured production and gates, observation, completion, shutdown.
- Review Focus check: Missing readiness inputs, disclosure, premature activation, withdrawal/replacement integrity, honest incomplete outcomes and tracking/access boundaries are each pinned to Tasks 1, 2, 5, 6, 7 and 8.
- Scope check: No application source or migration is changed. Execution cannot begin Gate B without private owner information and stage approval.
