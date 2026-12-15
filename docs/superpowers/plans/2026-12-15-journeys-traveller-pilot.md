# Journeys Traveller Pilot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** — Qualify an invited Journeys pilot in which a traveller can carry a specific public place or answer into Studio, save and reopen a trip, and find a relevant published creator guide.

**Architecture** — Check current membership in one designated pilot run and the reviewed destination before exposing the contextual journey or recommendations. Reuse the existing Studio, trips, verified public guide reader and request-only booking flows. Qualify the pilot with journey-flow measurement disabled, then qualify the four measurement fixes separately.

**Tech stack** — Next.js App Router, TypeScript, Supabase PostgreSQL, Node tests and Chromium via Playwright.

**Spec** — [Journeys traveller pilot design](../specs/2026-12-15-journeys-traveller-pilot-design.md). Start from local design commit `a6ee4f58`, which includes the traveller implementation at `29d6b710`. Keep the original review ledger as evidence.

## Global constraints

- Pilot on Journeys only. Keep Kinnso.ai and Remix live. Preserve sitemap membership, language alternates, robots and canonicals. Keep the SEO migration, payments, paid scans and automatic publishing on hold.
- Use the existing signed-in pilot participant registry. Aim for four to six invited travellers across English and Hong Kong Traditional Chinese. Start with Hong Kong (`Q8646`) and Taipei (`Q1867`) if they qualify.
- Keep `KINNSO_JOURNEY_FLOW_ENABLED` off for the entire pilot. No new v2 grants, journey storage, journey events or new Operations funnel during the pilot. Preserve ordinary analytics preferences and withdrawal, including older browsers.
- Reuse the existing device and account save, owner access, reviewed destination import and guide publication checks. Keep the device draft on the device. Submit booking requests only through the existing user-confirmed path.
- Use disposable, guarded connected fixtures. Keep participant identities, invitation codes and operational evidence out of tracked files and the source archive. Add each distributed source/test file to `apps/journeys/scripts/source-manifest.json`. Use the exact revision recorded for each release check.

## Review focus

- An active participant in a different run cannot gain access, even when the existing pilot self-view prefers that run. A paused run or revoked membership stops access on the next server request (Task 1).
- A contextual URL, shared cache or direct shelf request cannot bypass the membership and destination checks. Loss of pilot access must leave ordinary trips, recovery and booking requests usable (Task 3).
- An old client or existing v2 cookie cannot re-enable measurement during the pilot. A user can still withdraw permission and clear existing data (Task 2).
- A browser test must reach the guide shelf through the real saved-trip receipt link and complete owner checks before asserting what account B can see (Task 4).
- Failed storage writes, referral withdrawal and an intentionally unlinked import must not misattribute or erase a durable product action (Tasks 6–7).

### Task 1: Exact-run access policy and destination qualification

**Files** — Create `apps/journeys/lib/pilot/traveller-access.ts`, `apps/journeys/tests/traveller-pilot-access.test.mjs`, an ordered migration named `*_kinnso_traveller_pilot_access.sql` and `supabase/tests/traveller_pilot_access.sql`. Reuse the registry contracts in `lib/contracts/pilot.ts` and approved mapping reader in `lib/seo/public-destinations.ts`. Update the Journeys source manifest.

**Interfaces** — `getTravellerPilotAccess(client, env): Promise<ReadonlySet<string> | null>` returns the configured, qualified city QIDs for an entitled session. The new narrow RPC `can_use_kinnso_traveller_pilot(p_run_id uuid)` returns a boolean for the current authenticated actor and exact run. Server-only configuration uses `KINNSO_TRAVELLER_PILOT_RUN_ID` and `KINNSO_TRAVELLER_PILOT_CITY_IDS`. Empty or invalid configuration closes access. The existing trip-intent and guide-matching flags still control their features.

- [ ] Add tests for the entitled traveller in the running designated run, a member of two runs, a different run, a non-traveller, an invited but inactive traveller, withdrawal, pause, backend error and invalid config. Test RPC privileges for anonymous and authenticated clients. Run the focused tests and confirm the policy is missing.
- [ ] Implement the exact-run check against the existing active traveller membership, after proving current actor identity using the existing pilot auth fence. Match `run_id` and current actor together, and require the existing participation notice acceptance for that run. Include a superseded notice in the denial test. The general pilot self-view chooses one membership and is unsuitable for testing an exact run. Expose no participant details in this RPC. Avoid shared caching of the result.
- [ ] Parse and validate the configured list with the existing QID and UUID rules. Reuse `resolveDestinationIdForCity` to qualify a city when serving the feature. Validate source place visibility and reviewed membership for a place entry. Check guide coverage once during candidate qualification, and let the existing shelf return honest empty or unavailable states if content changes afterward.
- [ ] Run `node --experimental-strip-types --test tests/traveller-pilot-access.test.mjs` from `apps/journeys` and run `supabase/tests/traveller_pilot_access.sql` against the migration-built disposable target. Expect passes for every allow/deny case. Commit the policy and its tests by path.

### Task 2: Keep v2 measurement off while ordinary consent still works

**Files** — Modify `apps/journeys/app/api/telemetry/consent/route.ts`, `app/travel/TelemetryConsent.tsx`, `app/travel/WalkMeasurementConsent.tsx`, `app/travel/Workbench.tsx`, the route call sites passing server feature decisions and `lib/journey-flow/consent.ts`. Extend `tests/telemetry-consent.test.mjs` and `tests/journey-flow-api.test.mjs`. Check writers in `lib/journey-flow/write.ts` and browser calls in `lib/journey-flow/client.ts`, `TripIntentAction.tsx` and `TripIntentGuides.tsx`.

**Interface** — `journeyMeasurementEnabled(env): boolean` is true only with explicit journey measurement enablement and no pilot run configured. Presence of a pilot run configuration suppresses v2 even if a measurement flag is accidentally switched on. The consent UI receives the server decision as a prop. The POST and writers enforce it independently.

- [ ] Test the pilot with the measurement flag off and with it mistakenly on. A direct `accepted:true, version:"v2"` request yields no new grant, with no v2 `Set-Cookie` header. An ordinary acceptance still uses the existing v1 aggregate path. Withdrawal after a previous v2 grant must work. A warm browser with an existing v2 cookie and stored flow must create no new journey keys or requests. Verify the Operations funnel endpoint and view remain unavailable.
- [ ] Wire the server policy through the v2 issuance route, consent notice, both notices' call sites, journey API and server writers, shelf/guide event handlers and Ops route and view. Keep the existing v1 copy, field metrics and withdrawal path functioning. Allow existing v2 withdrawal to attempt current-flow deletion; clear local tracking. Suppress new v2 storage and sends on every browser entry to this flow. Pilot UI paths use the same ordinary trip, bookmark and booking commands regardless of storage state.
- [ ] Run `node --experimental-strip-types --test tests/telemetry-consent.test.mjs tests/journey-flow-api.test.mjs tests/journey-flow-events.test.mjs tests/journey-flow-report-api.test.mjs` from `apps/journeys`. Expect every flag and consent combination to pass. Commit this boundary separately.

### Task 3: Gate the real traveller path and both guide endpoints

**Files** — Modify `apps/journeys/app/[locale]/places/[slug]/page.tsx`, `app/[locale]/places/cities/[city]/page.tsx`, `app/[locale]/places/PlanningNotes.tsx`, `app/[locale]/readings/page.tsx`, `app/[locale]/[[...route]]/page.tsx`, `app/api/public-guides/matched/route.ts`, `app/api/trips/[id]/matched-guides/route.ts`, `app/travel/TripIntentGuides.tsx`, `app/travel/TripWorkspace.tsx` and `app/travel/GuestPlanner.tsx`. Extend `tests/world-ui.test.mjs`, `tests/trip-intent-actions.test.mjs`, `tests/trip-intent-studio.test.mjs`, `tests/trip-guide-matches-api.test.mjs` and `tests/trip-intent-guides.test.mjs`.

**Interfaces** — Outside the pilot, preserve the original public pages and generic Studio. Within the pilot, the existing device-match route takes the same bounded city QID and destination UUID and requires the signed-in same-origin session. The account-match route derives its destination from the owner-checked trip snapshot and the current qualified mappings. Both routes return private, no-store responses.

- [ ] Test the signed-out and nonpilot variants of a place, city, answer and readings page, including direct `workroom/plan` queries and a forged city or destination. Test device and account endpoints directly as an anonymous visitor, nonparticipant, active participant, removed participant and wrong trip owner. Test with both eligible and out-of-scope destinations and simulate a shared response being requested by two different sessions.
- [ ] Apply Task 1's policy at the server render for the contextual actions and the Studio resolver boundary. Every answer card uses its own verified city and topic. Keep generic Studio accessible on a denied or stale contextual link. Keep private variants out of shared caches using request-scoped auth and explicit private/no-store response handling. Verify the HTTP response headers on the protected build; a dynamic render alone is insufficient evidence.
- [ ] Use `apiContext` and exact-run membership for both shelf routes, while keeping the account owner check and the device route's existing QID/UUID revalidation. Pass only the approved city context and use the browser's existing session for device matching. Keep the ordinary trip editor and normal draft import/recovery paths available if eligibility changes. Keep import destination context as a user-supplied selection subject to existing SQL provenance and owner checks. It grants no pilot access on its own. Verify a direct import cannot grant entitlement or make either guide shelf available to a nonparticipant.
- [ ] Run `node --experimental-strip-types --test tests/world-ui.test.mjs tests/trip-intent-actions.test.mjs tests/trip-intent-studio.test.mjs tests/trip-guide-matches-api.test.mjs tests/trip-intent-guides.test.mjs` from `apps/journeys`. Expect eligible paths to work and other paths to fall back or be denied without exposing a shelf. Commit the integration and regressions by path.

### Task 4: Qualify the connected candidate and prove the stop procedure

**Files** — Extend `apps/journeys/tests/e2e/trip-intent-loop.spec.ts` for credential-free regressions. Add `apps/journeys/tests/e2e/traveller-pilot-connected.spec.ts` to `playwright.connected.config.ts` and the source manifest. Use `apps/journeys/scripts/test-integration.mjs`, the existing connected workflow in `.github/workflows/journeys.yml` and `scripts/verify-journeys-production.py`. Store the candidate evidence and mapping receipts privately.

- [ ] In the isolated migration-built target, qualify each proposed city using its reviewed mapping, one visible entry and at least one legitimately published creator guide that the actual reader can open. Exercise reviewed additive migrations and the fixture populations on the exact branch. If only one city qualifies, accept that city for the pilot. An alternate must pass the same checks. Keep the eligible city set to the verified set.
- [ ] Add connected Chromium scenarios in both account languages. Enter from a real place and a real answer, preserve context and verify no automatic AI request. Save and reopen a device draft, confirm an account import, and use the receipt’s **Open saved trip** link to reach its shelf. Open a guide. Submit a request and retry only with approved fixtures. Exercise lost acknowledgement, a cancelled unsaved-edit departure, and a guide withdrawn between reads. Check keyboard use and a narrow mobile viewport.
- [ ] Add negative scenarios for direct URLs, revoked membership, account switch, a second account’s denied trip lookup and a nonpilot destination. Wait for each denial response before testing absence. Prove ordinary trips, bookmarks, request flow and recovery still work outside the pilot. Assert no new v2 grant, client tracking keys, journey requests or database ledger rows.
- [ ] Run `npm run test:integration` from `apps/journeys` using its guarded test target and `npm exec playwright test -- --config=playwright.connected.config.ts tests/e2e/traveller-pilot-connected.spec.ts` on the same isolated configuration. Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, and the public-entry trip-intent Chromium suite. Record cold retries, skips and environment blocks separately. The earlier missing `.env.test` and stale local schema are missing evidence for this release.
- [ ] Verify the candidate's exact revision/source archive and compare public URL membership, language alternates, robots and canonicals with the current Journeys deployment. Verify Kinnso.ai and Remix before any change and after an approved rollout. Rehearse pausing the run and disabling pilot entry. Reopen a saved account trip and an existing device draft after disabling. Keep the documented last-good deployment as an application fallback, and preserve saved data during any rollback.
- [ ] Commit the acceptance tests and prepare the evidence for the authorized production decision. Use a protected Journeys candidate before promoting a release. Apply only the checked, additive migrations in the authorized target. Keep pilot availability and enrolment behind the reviewed run and destination configuration.

### Task 5: Conduct the invited usability pilot

**Deliverable** — A private, non-identifying pilot readout. Use the existing pilot registry and approved participation notice. Keep invitations and contact details out of code and shared findings.

- [ ] After the release decision and candidate checks, enrol four to six invited travellers across both account languages. Confirm the instructions clearly distinguish a device draft, an account trip and a request. Schedule an initial run and a later reopening task. Give participants an optional genuine booking-request path where available.
- [ ] Record totals for eligible sessions, reaching Studio with the correct context, successful device and account saves, later reopening, guides found useful, booking form visits and requests the traveller chose to submit. Record where help was needed. Keep observed denominators and omit personal notes, names, itinerary text and identifiers.
- [ ] Stop enrolment and pause the run if a privacy, owner-access or save/recovery check fails. At the end of the observed sessions, select the next change using the first material drop-off. Fix Studio-to-save friction first when travellers struggle to save or reopen. Brief creators when the guide shelf is the gap. Improve the request handoff when people find guides useful and choose to submit requests.

### Task 6: Repair referral withdrawal and account invalidation for later measurement

**Files** — Use `apps/journeys/lib/journey-flow/{write,client,consent}.ts`, `lib/trips/local-drafts.ts`, `lib/discovery-metrics/referral.ts`; extend `tests/journey-flow-api.test.mjs`, `tests/journey-flow-events.test.mjs` and `tests/integration/journey-flow.test.mjs`. Use a forward migration for a change to `record_kinnso_journey_flow`. The pilot's off policy remains in place.

- [ ] Add a regression for an already started, attributed flow that later declines referral attribution while retaining v2. For later stages, check the current referral grant and privacy signals at write time. Make an explicit `unknown` valid for a later observation of a previously attributed flow. Reject arbitrary replacement providers. Use the event's permitted provider in both daily and finalized cohort source breakdowns. When one flow has several observations at one stage, put it in only one cohort source bucket, with `unknown` taking precedence. Test the result before and after pruning. Preserve stage-order checks and replay without duplicate counts.
- [ ] Add a two-tab regression in which a binding writer has captured the old generation and account invalidation hits a storage quota failure. Make invalidation and persistence fail closed under the same cross-tab fence. If identity fencing cannot be confirmed, disable measurement for the affected browser grant; keep ordinary account recovery and writes functional. Test withdrawal and regrant alongside the quota case.
- [ ] Verify the regressions on a disposable target with measurement enabled only for those fixtures. Run the focused API and browser-storage suites and `npm run test:integration` under the guarded runner. Commit these privacy fixes by path.

### Task 7: Repair the weekly shelf report and unlinked-account conversions

**Files** — Use `apps/journeys/app/[locale]/ops/discovery/TripIntentReport.tsx`, `lib/journey-flow/report.ts` and, where needed, a forward SQL migration after Task 6 modifying `record_kinnso_journey_flow`. Extend `tests/journey-flow-report.test.mjs` and `tests/integration/{journey-flow,journey-flow-report}.test.mjs`.

- [ ] Seed different weekly and monthly shelf counts. Render the completed weekly cohort from `weekly.shelves`, with city, locale, empty count and observed denominator. Check a genuine 0% and a missing denominator. Preserve the 28-day descriptive counts as a distinct view; missing weekly evidence stays unavailable.
- [ ] Test a confirmed contextual import for an approved city whose place membership is missing or withdrawn, yielding a valid trip with a null destination. Use the trusted, successful import receipt and selection to count it once under `account_trip_saved`, including replay. Retain null destination authority for that flow and deny its guide attribution. Cover an unrelated trip and an invalid linked destination to ensure they still cannot enter this path.
- [ ] Verify raw write → cohort maturity → aggregation → seven-day pruning → repeated pruning → report in the isolated DB. Keep raw retention at seven days. Check withdrawal and the separate device/account outcomes. Commit the reporting and conversion fixes by path.

### Task 8: Qualify measurement as a later release

**Deliverable** — A private go/no-go record bound to the exact revision, deployment, consent wording and retained-data behavior.

- [ ] Verify all four measurement regressions and connected tests on the exact candidate. Review English and Hong Kong Traditional Chinese v2 copy and privacy disclosure for the permitted linking period, referral preferences and withdrawal. Confirm actual retention job ownership, execution and successful aggregation in the deployment target. Preserve existing scheduled-job ownership.
- [ ] Obtain the measurement release decision after these checks. End the invite-only pilot configuration before enabling journey measurement. Verify independent feature switches and the legacy-site and indexing holds again. Report the first complete seven-day cohort before interpreting rates, with separate account and device outcomes and explicitly unavailable data where coverage is missing.

## Sequencing

Tasks 1–3 are the product integration path. Task 4 qualifies the protected candidate and Task 5 requires the production pilot decision. Tasks 6–7 can advance alongside pilot qualification, using sequential commits or separate checkouts where the files overlap. Task 8 follows the pilot and the four fixes. Measurement work has its own release gate and does not extend the pilot's data collection.
