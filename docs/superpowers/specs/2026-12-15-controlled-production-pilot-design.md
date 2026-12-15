# Controlled production traveller pilot design

**Status:** proposed
**Date:** 2026-12-15
**Depends on:** the traveller-only pilot runs in draft PR #142 at `966d6198`, [the traveller pilot design](2026-12-15-journeys-traveller-pilot-design.md) and [traveller-only pilot runs](2026-12-15-traveller-only-pilot-runs.md)

## 1. Intent

Run a small, time-boxed pilot on `https://kinnso-os.vercel.app` with four to six invited travellers across English and Hong Kong Traditional Chinese. Learn where the real journey works, where travellers need help and which product improvement should come next.

The journey to observe is:

```text
Place or travel answer
  → Plan with Studio
  → device draft or saved account trip
  → reopened trip
  → matching creator guide
  → return visit or request form
```

This phase turns the implemented and connected-tested flow into evidence from real use. It keeps journey measurement off. A quantitative conversion release comes after this usability pilot, with its own privacy and retention approval.

## 2. Current state

- Draft PR #142 at `966d6198` contains the traveller-only registry, bilingual Operations and participant experiences, exact-run access and connected acceptance. Its CI checks passed.
- Production has no active pilot configuration, no real traveller run and no issued invitations.
- Hong Kong and Singapore have inspected public entries, answers and creator guides. Their reviewed full-city destinations, approvals and place memberships remain pending.
- The shared hosted database still needs the candidate migrations and city mapping records verified against its migration ledger.
- Journey tracking is off. Payments, paid scans and automatic publishing stay off, and booking remains request-only.

## 3. Goals

1. Make the pilot available only to active, consenting required travellers in one designated production run.
2. Offer context-preserving planning from reviewed Hong Kong and Singapore entries in English and Hong Kong Traditional Chinese.
3. Confirm that a traveller can keep a device draft, import an account trip, reopen it and find an eligible creator guide.
4. Record only the observations needed to identify the first recurring usability blocker.
5. Leave Kinnso.ai, Remix, the current public URL set and existing traveller records available throughout.
6. Make pause, withdrawal and full pilot shutdown fast while preserving travellers' saved trips and local drafts.

## 4. Non-goals

- No v2 journey tracking, Ops conversion funnel or attribution claim.
- No SEO migration, redirects, new indexable route family or canonical change.
- No change to Kinnso.ai or Remix availability.
- No payments, checkout, paid AI scans, automatic guide publication or automatic booking creation.
- No expansion beyond Hong Kong and Singapore in this pilot.
- No public launch, broad creator recruitment or new agent/MCP capability in this phase.

## 5. Anti-goals

The pilot fails its safety boundary if any of these happen:

- A signed-out visitor, outsider, removed participant or nonpilot destination receives pilot controls or a guide shelf.
- A real invitation is issued before the exact release, rehearsal, mapped destinations and notices are ready.
- A participant's private trip text, email, identity or raw invitation code enters a report, repository, source archive or analytics counter.
- Journey events or v2 consent grants are written during the pilot.
- The pilot changes sitemap membership, robots allowlists, canonicals or hreflang.
- A pause or withdrawal breaks ordinary account trips, account recovery, bookmarks or request history.

## 6. Approaches considered

| Approach | Benefit | Cost |
|---|---|---|
| **Controlled production pilot** | Produces direct usability evidence from the complete loop with measurement still off. | Requires a production release decision, hosted schema work, reviewed city mappings and participant facilitation. |
| Creator-supply sprint first | Increases guide coverage before inviting travellers. | Delays traveller evidence and assumes missing guides are the main risk. |
| Instrumented release | Adds funnel counts and return measurements from the start. | Adds a privacy and retention release gate, and a very small cohort produces unstable rates. |

**Selected approach:** controlled production pilot. It answers the immediate usability questions without coupling them to a measurement launch.

## 7. Cohort, cities and timing

- **Cities:** Hong Kong `Q8646` and Singapore `Q334`.
- **Cohort:** up to six invited travellers. Plan for six invitations to absorb a withdrawal, with at least four eligible required travellers remaining for real-run completion.
- **Languages:** both English and Hong Kong Traditional Chinese flows must be represented. Do not infer a participant's language from email, location or device. Ask them.
- **Participant sourcing:** the owner supplies eligible participants through an approved private channel. Names, email addresses, invite codes and individual notes never enter Git, the source archive or this design.
- **Calendar window:** target fourteen days from the first live session, including a return check two to seven days after each first session. The operator can adjust dates privately without changing the product.
- **Session format:** one facilitated introduction and a later return check. Encourage exploration, ask the traveller to keep the screen under their control and record help only when it is offered.

The pilot is usability evidence. It does not establish conversion rates, revenue, search recovery or AI citation impact.

## 8. Production release shape

### 8.1 Candidate and off state

The release candidate is the merged main revision containing PR #142 plus the reviewed pilot mapping and verification changes. The source archive, deployed revision and rehearsal candidate SHA must identify that same commit.

Merge and normal production deployment happen with the pilot closed:

- `KINNSO_TRAVELLER_PILOT_RUN_ID` and `KINNSO_TRAVELLER_PILOT_CITY_IDS` are absent.
- `KINNSO_JOURNEY_FLOW_ENABLED=false`.
- `KINNSO_TRIP_INTENT_PUBLIC_ENABLED` is absent or false.
- The pilot capability remains absent until the activation stage.

This lets schema and application changes ship while all public and signed-in behaviour stays on its existing path. The candidate is verified on production before any pilot configuration or real invitation is created.

### 8.2 Hosted database changes

Apply the candidate's additive migrations to the shared Supabase project only after:

1. A provider backup or verified restore point exists for the project and its timestamp is recorded in the private release record.
2. Read-only inventories record the hosted migration ledger, relevant table counts and existing destination, guide, place and membership records.
3. The migration set has passed isolated upgrade and rollback-only lifecycle tests.

Do not reset, reseed or broadly clean the shared project. Apply the exact reviewed migration stream. Record post-apply ledger versions and row deltas. Any failed or partial migration blocks activation before participant data exists.

### 8.3 Reviewed city mappings

Create a reviewed, additive mapping migration for Hong Kong and Singapore. It must:

- create or select one unambiguous active full-city destination for each city;
- attach only explicitly reviewed active city anchors and public attractions;
- preserve existing district-only destinations and their associations;
- bind the matching rules so eligible published guides resolve to the approved city destination;
- fail on missing or ambiguous source rows instead of choosing by name similarity.

The acceptance set includes the current public guides and entries listed in the private facilitator sheet, checked again at release time. A withdrawn, renamed or ineligible guide is handled through an explicit mapping review. Do not restore withdrawn content to make a fixture pass.

The migration is exercised on an isolated database with pre-existing district records and rolled-back verification. Before activation, read-only production checks must prove one unambiguous destination per city, the intended approvals and memberships, an openable eligible guide and at least one verified contextual entry. Both English and Hong Kong Traditional Chinese must be represented across the agreed entry set, with each chosen entry verified in its rendered language.

### 8.4 Production configuration

The pilot remains closed until all earlier gates pass. Activation then sets:

| Setting | Pilot value |
|---|---|
| `KINNSO_TRAVELLER_PILOT_RUN_ID` | UUID of the designated production traveller run |
| `KINNSO_TRAVELLER_PILOT_CITY_IDS` | `Q8646,Q334` |
| `KINNSO_TRIP_INTENT_LOOP_ENABLED` | `true` |
| `KINNSO_TRIP_GUIDE_MATCHING_ENABLED` | `true` |
| `KINNSO_ENABLED_CAPABILITIES` | Existing production capabilities plus `pilot` |
| `KINNSO_JOURNEY_FLOW_ENABLED` | `false` |
| `KINNSO_TRIP_INTENT_PUBLIC_ENABLED` | Absent or false |

The pilot configuration overrides accidental public measurement enablement. Verification must still prove the configured value is false and that v2 consent and journey-flow writes are rejected.

Configuration changes use the normal Vercel production environment and deployment flow. The candidate commit and source archive stay unchanged.

### 8.5 Run rehearsal and activation order

1. Deploy the candidate with the pilot closed.
2. Apply the reviewed hosted migrations and city mapping migration.
3. Verify the live candidate, public baseline and off-state boundaries.
4. Create a synthetic `traveller` rehearsal run on the hosted project for the exact production commit SHA and production origin.
5. Complete the same-type rehearsal with at least two eligible synthetic travellers. If needed for end-to-end checks, point a protected verification deployment at this rehearsal run. Real participants are not involved.
6. Create and configure the real `traveller` run with the rehearsal as its evidence. Pin approved participation and privacy notices, operational owner references and the private channel. Use four to six required traveller slots.
7. Invite and activate the starting cohort through individually issued, expiring invitations. Travellers claim their own invitations and accept the current notices.
8. Only after four to six required travellers are active and consenting, move the run to `running`.
9. Activate the production pilot configuration for that real run. Verify outsider, signed-out, nonpilot-city, pause and withdrawal denial before the first scheduled session.
10. Observe sessions and return visits. Add a replacement only through the ordinary invitation and consent path if the active cohort drops below the completion minimum.
11. Complete the run only when the registry's real-run gates and all seven evidenced checks are satisfied. Otherwise pause or cancel and report the gap.

No production mapping is made into a collaboration or walk run. No synthetic creator or merchant slot is inserted into a traveller-only run.

## 9. What the traveller sees

Eligible pilot participants see contextual actions from reviewed public places, city pages and travel answers. Opening one shows the selected place, city or question in Studio. The action does not call an AI model.

The traveller can:

1. Keep an editable draft on the device and reopen it.
2. Import a confirmed trip to their account and open it from the confirmation.
3. Reopen the saved trip from My trips without the original link.
4. See up to three eligible published creator guides for the mapped destination, with an honest empty or unavailable state.
5. Open a matching guide and, if available, reach the existing request-only form. Submitting a request remains optional and requires the traveller's own action.

Saved trips and requests remain usable when the pilot pauses or ends. The pilot-only contextual entry and guide matching close.

## 10. Observation and evidence

- Use the private facilitator sheet. Record group totals and short non-identifying observations.
- Keep device-save, account-import, guide-open, guide-useful, request-form reach and genuine request submission as separate facts.
- Mark steps the facilitator did not observe as unavailable. Use the number of people who reached a step as its denominator.
- Do not store names, contact details, invitation codes, trip text, private notes, screenshots, raw prompts or individual histories in the readout.
- Existing privacy-preserving aggregate discovery counters may continue under their current preference. They are not treated as linked pilot evidence.
- A help prompt is a finding, not a failure by the traveller. Record what was unclear and whether the traveller recovered unaided.

## 11. Failure handling and rollback

| Event | Response |
|---|---|
| Hosted migration mismatch or failure before activation | Stop. Restore from the recorded provider restore point only with separate authorization. Keep pilot closed. |
| Missing, ambiguous or withdrawn city content | Keep that city closed and resolve the mapping or guide through review. Do not enable real invitations for an unready city. |
| Suspected access leak or wrong-guide match | Pause the designated run immediately. Confirm pilot controls and shelf reads return `403`, then investigate. |
| Participant asks to withdraw | Record withdrawal through the registry. Stop pilot access for their slot. Preserve ordinary saved trips, drafts, bookmarks and requests. |
| Guide withdrawn during the pilot | Show the honest empty or unavailable state. Do not substitute an unrelated guide. |
| Session or service instability | Pause the run, keep ordinary account recovery available and reschedule after the fault is understood. |
| Accidental tracking concern | Confirm `KINNSO_JOURNEY_FLOW_ENABLED=false`, reject v2 consent and inspect new-row counts. Pause the run until the boundary is verified. |

Pausing the run immediately closes exact-run access and matching. For a longer shutdown, remove the run and city configuration and deploy the same candidate with pilot flags off. Saved account data remains intact. No destructive database rollback is part of ordinary shutdown.

## 12. Verification and release gates

### Before merge and deployment

- PR CI is green on the final revision.
- The city mapping migration has isolated upgrade, existing-record preservation and rolled-back verification.
- An independent review finds no blocking issue in the mapping or release checks.
- The production source archive matches the deployed revision.

### With the pilot closed

- All existing Journeys routes remain healthy, including English and Hong Kong Traditional Chinese public entries and private trip recovery.
- The existing 415-URL sitemap membership, hreflang groups, canonicals and robots allowlist remain unchanged.
- Kinnso.ai and Remix return their normal public pages.
- Pilot contextual actions are absent for outsiders. Pilot guide endpoints return `403`.
- v2 consent returns `403` with no grant cookie, and no journey-flow event is written.
- Hosted migration ledger, destination records and existing counts reconcile with the recorded baseline.

### Before the first traveller session

- The same-type production rehearsal is completed on the exact candidate SHA.
- The real run references that rehearsal and has current notices, owner references, private channel and four to six active consenting required travellers.
- Hong Kong and Singapore each pass mapped destination, eligible entry and openable creator guide checks. The chosen entry set covers both English and Hong Kong Traditional Chinese and each entry is verified in its rendered language.
- An invited account can traverse the real path without automatic AI calls. Outsider, signed-out and nonpilot-city requests stay denied. Device and account recovery still work after pause and withdrawal.
- No new journey-flow rows or v2 grants appear during acceptance.

### During the fourteen-day window

- Check the Operations control room and service health daily for access, invitation, session or request errors.
- Keep a named support and privacy contact ready through the private channel.
- Review the facilitator totals after first sessions and again after return visits.

## 13. Readout and next-phase decision

The readout reports the invited denominator, how many reached each observed step, where assistance was needed and which points recovered without help. It does not report a conversion target or infer causality from six people.

Choose the next build from the first repeated blocker:

| Pattern | Next product work |
|---|---|
| Travellers reach Studio but struggle to save, import or reopen a trip | Fix the Studio-to-trip and recovery handoff first. |
| Travellers save trips but receive no useful guide | Turn the observed gaps into reviewed creator assignments and guide coverage. |
| Travellers open useful guides but hesitate at the request step | Improve the request explanation and handoff while keeping bookings request-only. |
| The loop works with limited help and return visits are credible | Prepare a separate measured release and consider a wider city or creator cohort. |

After the chosen improvement is assessed, consider v2 measurement, more cities, creator supply automation or agent integrations as separate releases.

## 14. Ownership and delivery boundaries

The release includes reviewed software changes for city mappings and any missing read-only production verification. It also includes a private operational release record, the existing facilitator sheet and a blank group readout.

Production deployment, hosted migrations, enabling the pilot flags, creating the real run and issuing real invitations each require the approved rollout decision. The implementation plan must make those steps explicit and stop before each side effect that needs authorization.

The owner supplies the approved cohort and private delivery channel. The privacy owner supplies final notice versions and digests. The support owner holds the private response channel and knows how to pause the run. No names or contact details are needed in the repository to build the release.

## 15. Builder decisions

- Use the existing traveller run type and Operations workflow. Add no new collaboration or walk semantics.
- Keep the release behind off-by-default configuration. The first production deployment is safe without pilot access.
- Treat the reviewed mapping migration as part of the candidate and keep it additive.
- Use the existing held-out access, no-store caching and matching APIs. Do not add a public anonymous shortcut for pilot access.
- Use the existing request-only booking form. Pilot observation does not create or automate requests.
- Complete the real run only through registry gates. An incomplete pilot reports its gap instead of fabricating completion.
