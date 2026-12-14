# Measured Trip-intent Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect public Places and travel answers to Plan with Studio, confirmed trips, matching published guides, return visits and request-only booking interest, with optional seven-day consent-based measurement.

**Architecture:** Public server pages resolve a bounded destination context and render contextual Plan actions. Studio carries that context into existing manual trip creation. A new server-side guide matcher powers a saved-trip shelf. A separate private journey-flow service joins consented stages by an opaque flow ID without storing actor IDs, prompts or raw visitor identifiers.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Supabase PostgreSQL and PostgREST, Node test runner, Playwright, Vercel

**Spec:** [Measured trip-intent loop design](../specs/2026-12-14-trip-intent-loop-design.md)

## Global Constraints

- Use a new optional `v2` analytics-consent boundary with seven-day browser and server retention.
- Store no raw actor IDs, public-flow UUIDs, IP addresses, user agents, prompts, private notes or search queries in journey-flow records.
- Resolve Wikidata QIDs to approved destination UUIDs. When resolution fails, keep visible context but create no destination-linked trip and show no guide shelf.
- Require exact destination or normalized city matching. Never fill the shelf with unrelated guides.
- Return at most three currently published guides from active creators with public profiles.
- Keep device-saved and account-confirmed trips separate throughout measurement and reporting.
- Preserve all seven public languages and English/Hong Kong Chinese account flows.
- Keep payments, paid scans, automatic publishing, SEO migration, Kinnso.ai canonical rules and Remix availability unchanged.
- Gate the public actions, matching and measurement independently with `KINNSO_TRIP_INTENT_LOOP_ENABLED`, `KINNSO_TRIP_GUIDE_MATCHING_ENABLED` and `KINNSO_JOURNEY_FLOW_ENABLED`.
- New distributed files must be added to `apps/journeys/scripts/source-manifest.json`.

## Review Focus

- A traveller with denied or expired consent must still complete the entire planning flow, with no hidden token retained.
- A forged or stale context must never create a trip under the wrong city or display another destination's guides.
- Withdrawn, future, synthetic, orphaned-author or malformed guides must never appear in a saved-trip recommendation.
- Retried trip, bookmark and booking writes must not duplicate a flow stage or associate the result with the wrong account.
- Context cards, guide shelves and Ops reports must remain usable at 320px and with keyboard or screen-reader navigation.

---

### Task 1: Consent v2 and bounded planning context

**Files:**
- Create: `apps/journeys/lib/journey-flow/contracts.ts`
- Create: `apps/journeys/lib/journey-flow/consent.ts`
- Modify: `apps/journeys/lib/telemetry/events.ts`
- Modify: `apps/journeys/app/api/telemetry/consent/route.ts`
- Modify: `apps/journeys/app/travel/TelemetryConsent.tsx`
- Modify: `apps/journeys/app/travel/DiscoveryReferral.tsx`
- Modify: `apps/journeys/app/api/telemetry/discovery/route.ts`
- Test: `apps/journeys/tests/journey-flow-contract.test.mjs`
- Test: `apps/journeys/tests/telemetry-consent.test.mjs`

**Interfaces:**
- Produces: `TRIP_INTENT_SURFACES = ['place','city','answer'] as const`
- Produces: `JOURNEY_STAGES` and `JourneyStage` from the stage list below
- Produces: `TripIntentContext = {planSource: TripIntentSurface; cityId: string; destinationId: string | null; locale: PublicLanguage; placeId?: string; topic?: string}`
- Produces: `parseTripIntentContext(value: URLSearchParams, locale: PublicLanguage): TripIntentContext | null`
- Produces: `makeTripIntentHref(locale: PublicLanguage, context: TripIntentContext): string`
- Produces: `journeyConsentVersion = 'v2'`

Stage list:

```ts
export const JOURNEY_STAGES = [
  'plan_started', 'planner_opened', 'device_trip_saved',
  'account_trip_saved', 'matched_guide_opened',
  'matched_guide_bookmarked', 'trip_returned', 'booking_interest',
] as const;
```

- [ ] **Step 1: Write the failing context and consent tests**

Add tests asserting:

```js
assert.deepEqual(parseTripIntentContext(new URLSearchParams(
  'planSource=place&cityId=Q243&destinationId=11111111-1111-4111-8111-111111111111&placeId=Q243'
), 'en'), {
  planSource:'place', cityId:'Q243',
  destinationId:'11111111-1111-4111-8111-111111111111', locale:'en', placeId:'Q243',
});
assert.equal(parseTripIntentContext(new URLSearchParams('planSource=place&cityId=Paris'), 'en'), null);
assert.equal(parseTripIntentContext(new URLSearchParams('planSource=answer&cityId=Q243&topic=../../x'), 'en'), null);
assert.equal(parseTripIntentContext(new URLSearchParams('planSource=answer&cityId=Q243&topic=safe-answer_1'), 'en')?.topic, 'safe-answer_1');
```

Assert consent route stores `v2:accepted` or `v2:denied`, clears `kinnso.trip-intent.flow.v1` and `kinnso.trip-intent.trips.v1` on denial, and does not treat `v1:accepted` as journey-flow consent.

- [ ] **Step 2: Run the focused tests and verify they fail**

Run:

```powershell
Set-Location apps/journeys
node --experimental-strip-types --test tests/journey-flow-contract.test.mjs tests/telemetry-consent.test.mjs
```

Expected: FAIL because the context and v2 consent modules do not exist.

- [ ] **Step 3: Implement the context parser and v2 consent**

Implement a strict parser that:

- requires `planSource`, `cityId` and the current public locale;
- accepts only `Q[1-9][0-9]*` city/place IDs and UUID destination IDs;
- accepts answer topics matching `[a-z][a-z0-9_-]{0,115}`;
- rejects duplicate, unknown or overlong fields;
- emits the canonical account-language Studio href.

Change the consent cookie to `v2:accepted` / `v2:denied`. Update `readConsent` to accept only `v2:accepted` for this flow while preserving v1 for existing aggregate analytics. Update bilingual consent copy to disclose consented, pseudonymous planning-step counts for up to seven days and optional withdrawal.

- [ ] **Step 4: Run the focused tests and verify they pass**

Run the Step 2 command.

Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add apps/journeys/lib/journey-flow/contracts.ts apps/journeys/lib/journey-flow/consent.ts apps/journeys/lib/telemetry/events.ts apps/journeys/app/api/telemetry/consent/route.ts apps/journeys/app/travel/TelemetryConsent.tsx apps/journeys/app/travel/DiscoveryReferral.tsx apps/journeys/app/api/telemetry/discovery/route.ts apps/journeys/tests/journey-flow-contract.test.mjs apps/journeys/tests/telemetry-consent.test.mjs
git commit -m "add journey flow context and consent v2"
```

---

### Task 2: Resolve public city context to a destination UUID

**Files:**
- Modify: `apps/journeys/lib/seo/public-destinations.ts`
- Create: `apps/journeys/app/travel/TripIntentAction.tsx`
- Modify: `apps/journeys/app/[locale]/places/[slug]/page.tsx`
- Modify: `apps/journeys/app/[locale]/places/cities/[city]/page.tsx`
- Modify: `apps/journeys/app/[locale]/places/PlanningNotes.tsx`
- Modify: `apps/journeys/app/[locale]/places/places.module.css`
- Modify: `apps/journeys/scripts/source-manifest.json`
- Test: `apps/journeys/tests/trip-intent-actions.test.mjs`
- Test: `apps/journeys/tests/world-ui.test.mjs`

**Interfaces:**
- Consumes: `TripIntentContext` and `makeTripIntentHref` from Task 1
- Produces: `resolveDestinationIdForCity(cityId: string, env: Environment, transport: typeof fetch = fetch): Promise<string | null>`
- Produces: `<TripIntentAction context={TripIntentContext} label={string} />`

- [ ] **Step 1: Write failing resolver and page tests**

Assert the resolver:

- returns one destination UUID for an active `wikidata:Q...` place row with a non-null `destination_id`;
- returns `null` for zero or multiple rows;
- never uses a city title as a UUID fallback.

Render Place, City and answer views and assert:

```js
assert.ok(html.includes('href="/en/workroom/plan?planSource=place&amp;cityId=Q90&amp;destinationId=11111111-1111-4111-8111-111111111111&amp;placeId=Q243"'));
assert.match(html,/Plan this trip/);
assert.match(html,/Plan around this question/);
assert.doesNotMatch(filtered,/Plan this trip|Plan around this question/);
```

Assert unsupported locales and unavailable pages do not render the action.

- [ ] **Step 2: Run the focused tests and verify they fail**

Run:

```powershell
Set-Location apps/journeys
node --experimental-strip-types --test tests/trip-intent-actions.test.mjs tests/world-ui.test.mjs
```

Expected: FAIL because the resolver and action component do not exist.

- [ ] **Step 3: Implement the resolver and public actions**

The resolver performs one bounded anonymous PostgREST read against `places` using:

```text
provider=eq.manual
provider_place_id=eq.wikidata:Q...
status=eq.active
destination_id=not.is.null
select=destination_id
limit=2
```

Reject any response other than exactly zero or one row.

`TripIntentAction` renders a normal same-origin anchor, reads referral source without saving it in the URL, starts the consented journey flow on click, and then navigates. Without consent it navigates normally and creates no flow.

Place detail gets a primary **Plan this trip** action. City pages get **Plan a trip to {city}**. Each eligible answer gets **Plan around this question** with a safe answer slug topic. Keep the existing creator-guide action.

- [ ] **Step 4: Run focused and existing world UI tests**

Run the Step 2 command, then:

```powershell
npm test -- --test-name-pattern="planning answers|city pages|place names"
```

Expected: both commands PASS.

- [ ] **Step 5: Commit**

```powershell
git add apps/journeys/lib/seo/public-destinations.ts apps/journeys/app/travel/TripIntentAction.tsx "apps/journeys/app/[locale]/places/[slug]/page.tsx" "apps/journeys/app/[locale]/places/cities/[city]/page.tsx" "apps/journeys/app/[locale]/places/PlanningNotes.tsx" "apps/journeys/app/[locale]/places/places.module.css" apps/journeys/scripts/source-manifest.json apps/journeys/tests/trip-intent-actions.test.mjs apps/journeys/tests/world-ui.test.mjs
git commit -m "add contextual plan actions to discovery pages"
```

---

### Task 3: Carry context into Studio and trip creation

**Files:**
- Create: `apps/journeys/app/workroom/TripIntentContextCard.tsx`
- Create: `apps/journeys/app/workroom/useTripIntentContext.ts`
- Modify: `apps/journeys/app/workroom/ConversationHome.tsx`
- Modify: `apps/journeys/app/travel/Workbench.tsx`
- Modify: `apps/journeys/lib/trips/guest-drafts.ts`
- Modify: `apps/journeys/lib/studio/manual-trip.ts`
- Modify: `apps/journeys/app/travel/GuestPlanner.tsx`
- Test: `apps/journeys/tests/trip-intent-studio.test.mjs`
- Test: `apps/journeys/tests/manual-trip.test.mjs`
- Test: `apps/journeys/tests/e2e/studio-trip-draft.spec.ts`

**Interfaces:**
- Consumes: `parseTripIntentContext`, `TripIntentContext`
- Produces: `useTripIntentContext(searchParams: URLSearchParams): TripIntentContext | null`
- Produces: `<TripIntentContextCard context={TripIntentContext} onStart={...} onClear={...} />`
- Extends `GuestTrip` with `tripIntent?: TripIntentContext`

- [ ] **Step 1: Write failing Studio tests**

Assert Plan with Studio:

- shows `Sensō-ji · Tokyo` for a valid place context;
- inserts a template only after **Start with this place** is chosen;
- calls no AI endpoint during context rendering;
- clears all context through **Change destination**;
- passes the destination UUID into the trip input;
- preserves a device draft’s selected context after IndexedDB readback.

- [ ] **Step 2: Run and verify failure**

Run:

```powershell
Set-Location apps/journeys
node --experimental-strip-types --test tests/trip-intent-studio.test.mjs tests/manual-trip.test.mjs
```

Expected: FAIL because the context card and trip-intent draft field do not exist.

- [ ] **Step 3: Implement context handoff**

Parse context on the server and pass only the bounded object into the client planner. Show the localized context label from the public world place data. The start button sets editable text, with no automatic network request. Carry `destinationId` into `ManualTripInput` and `GuestTrip`. Reject malformed context by opening normal Studio.

When a malformed context is rejected, render normal Studio and record no stage. When a valid context renders, record `planner_opened` once for the active consented flow.

- [ ] **Step 4: Verify focused tests and existing Studio browser tests**

Run the Step 2 command and:

```powershell
npm exec playwright test -- --config=playwright.studio.config.ts tests/e2e/studio-trip-draft.spec.ts
```

Expected: both PASS.

- [ ] **Step 5: Commit**

```powershell
git add apps/journeys/app/workroom/TripIntentContextCard.tsx apps/journeys/app/workroom/useTripIntentContext.ts apps/journeys/app/workroom/ConversationHome.tsx apps/journeys/app/travel/Workbench.tsx apps/journeys/lib/trips/guest-drafts.ts apps/journeys/lib/studio/manual-trip.ts apps/journeys/app/travel/GuestPlanner.tsx apps/journeys/tests/trip-intent-studio.test.mjs apps/journeys/tests/manual-trip.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "carry discovery context into studio trips"
```

---

### Task 4: Add the private journey-flow ledger

**Files:**
- Create: `supabase/migrations/20261214150000_kinnso_journey_flow.sql`
- Create: `apps/journeys/lib/journey-flow/server.ts`
- Create: `apps/journeys/lib/journey-flow/write.ts`
- Create: `apps/journeys/app/api/journey-flow/route.ts`
- Modify: `apps/journeys/app/api/telemetry/consent/route.ts`
- Modify: `apps/journeys/app/api/cron/telemetry-retention/route.ts`
- Test: `apps/journeys/tests/journey-flow-api.test.mjs`
- Test: `apps/journeys/tests/integration/journey-flow.test.mjs`

**Interfaces:**
- Consumes: `TRIP_INTENT_SURFACES`, `JOURNEY_STAGES`, `TripIntentContext`, v2 consent
- Produces: `writeJourneyStage(input: WriteJourneyStage): Promise<boolean>` where input is `{flowId, stage, context, subjectId?, guideId?}`
- Produces: `delJourneyFlow(flowId: string): Promise<boolean>`
- Produces SQL RPCs `record_kinnso_journey_flow(...)` and `delete_kinnso_journey_flow(uuid)`

- [ ] **Step 1: Write failing contract and integration tests**

Assert:

- same `(flowId, stage, subjectId)` replays without incrementing;
- a second guide produces a second `matched_guide_opened` row;
- raw flow and trip UUIDs are absent from the table;
- malformed stages, sources, surfaces, locales, content and subjects are rejected;
- non-consented calls are rejected;
- withdrawal deletes every row for the current flow digest;
- rows older than seven days are removed.

- [ ] **Step 2: Run and verify failure**

Run:

```powershell
Set-Location apps/journeys
node --experimental-strip-types --test tests/journey-flow-api.test.mjs
```

Expected: FAIL because the table, RPC and API do not exist.

- [ ] **Step 3: Add the migration and server contract**

Create `kinnso_internal.journey_flow_events` with the columns from the design, `primary key(flow_digest, stage, subject_digest)`, checks for supported stages and 64-character digests, and no direct table privileges.

`record_kinnso_journey_flow` must:

- hash the flow and subject with `kinnso_internal.request_digest`;
- accept only approved dimensions;
- store a guide UUID only for guide/booking stages;
- return accepted/replayed;
- run with `security definer set search_path=''`;
- be executable only by `service_role`.

The API route validates same-origin, v2 consent cookie, payload size and the fixed schema before calling the writer. Measurement failure never blocks navigation.

- [ ] **Step 4: Run unit and isolated integration tests**

Run the Step 2 command, then the owned-database integration command:

```powershell
node --experimental-strip-types --test tests/integration/journey-flow.test.mjs
```

Expected: PASS with all fixture rows cleaned.

- [ ] **Step 5: Commit**

```powershell
git add supabase/migrations/20261214150000_kinnso_journey_flow.sql apps/journeys/lib/journey-flow/server.ts apps/journeys/lib/journey-flow/write.ts apps/journeys/app/api/journey-flow/route.ts apps/journeys/app/api/telemetry/consent/route.ts apps/journeys/app/api/cron/telemetry-retention/route.ts apps/journeys/tests/journey-flow-api.test.mjs apps/journeys/tests/integration/journey-flow.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "add private journey flow measurement"
```

---

### Task 5: Add confirmed trip, guide and booking stages

**Files:**
- Create: `apps/journeys/lib/journey-flow/client.ts`
- Modify: `apps/journeys/app/api/trips/route.ts`
- Modify: `apps/journeys/app/api/bookmarks/route.ts`
- Modify: `apps/journeys/app/api/booking-requests/route.ts`
- Modify: `apps/journeys/app/api/return-visit/route.ts`
- Modify: `apps/journeys/app/travel/GuideWorkspace.tsx`
- Modify: `apps/journeys/app/travel/BookingRequestPanel.tsx`
- Modify: `apps/journeys/app/travel/TripWorkspace.tsx`
- Test: `apps/journeys/tests/journey-flow-events.test.mjs`
- Test: `apps/journeys/tests/booking-request-api.test.mjs`
- Test: `apps/journeys/tests/trips-api.test.mjs`

**Interfaces:**
- Consumes: `writeJourneyStage`
- Produces: `journeyFlowHeaders(flowId?: string): HeadersInit`
- Produces: `bindTripFlow(tripId: string, flowId: string): void`
- Produces: `readTripFlow(tripId: string): string | null`
- Request header: `X-Kinnso-Journey-Flow: <uuid>`

- [ ] **Step 1: Write failing success-boundary tests**

Assert stages are recorded only after confirmed success:

- `create_trip_v2` success → one `account_trip_saved`;
- bookmark success → one `matched_guide_bookmarked`;
- booking-request success → one `booking_interest`;
- return RPC accepted → one `trip_returned`;
- malformed, unavailable or unknown writes → zero stage events;
- retry with the same request ID → one stage event;
- missing or expired v2 consent → zero linking events while the product write still succeeds.

- [ ] **Step 2: Run and verify failure**

Run:

```powershell
Set-Location apps/journeys
node --experimental-strip-types --test tests/journey-flow-events.test.mjs tests/booking-request-api.test.mjs tests/trips-api.test.mjs
```

Expected: FAIL because the stage hooks and local flow mapping do not exist.

- [ ] **Step 3: Implement event emission and local trip binding**

Store the active flow in `localStorage` with:

```ts
{id, context, expiresAt, createdAt}
```

Store trip-to-flow mappings under a separate seven-day key. Clear both on v2 denial or account switch. Send the flow header only for same-origin API calls. Server routes validate the UUID and record the stage after durable success.

The trip page calls the return endpoint at most once per Hong Kong day when reopening a trip older than 24 hours. Guide clicks record `matched_guide_opened`. Booking success records `booking_interest` with the guide UUID.

- [ ] **Step 4: Run tests and verify failure isolation**

Run the Step 2 command and assert the known write still succeeds when the journey writer returns 503.

Expected: PASS with explicit `measurementUnavailable` diagnostics and no failed product action.

- [ ] **Step 5: Commit**

```powershell
git add apps/journeys/lib/journey-flow/client.ts apps/journeys/app/api/trips/route.ts apps/journeys/app/api/bookmarks/route.ts apps/journeys/app/api/booking-requests/route.ts apps/journeys/app/api/return-visit/route.ts apps/journeys/app/travel/GuideWorkspace.tsx apps/journeys/app/travel/BookingRequestPanel.tsx apps/journeys/app/travel/TripWorkspace.tsx apps/journeys/tests/journey-flow-events.test.mjs apps/journeys/tests/booking-request-api.test.mjs apps/journeys/tests/trips-api.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "record confirmed journey flow stages"
```

---

### Task 6: Match published guides to a saved trip

**Files:**
- Modify: `apps/journeys/lib/seo/public-guides.ts`
- Create: `apps/journeys/lib/seo/trip-guide-matches.ts`
- Create: `apps/journeys/app/api/trips/[id]/matched-guides/route.ts`
- Create: `apps/journeys/app/api/public-guides/matched/route.ts`
- Test: `apps/journeys/tests/trip-guide-matches.test.mjs`
- Test: `apps/journeys/tests/trip-guide-matches-api.test.mjs`

**Interfaces:**
- Consumes: existing `PublicGuideCard`, `projectPublicGuideCard`, `readActiveCreatorIds`
- Produces: `readTripGuideMatches(destinationId: string | null, cityLabel: string | null, env: Environment, transport: typeof fetch = fetch): Promise<TripGuideShelf>`
- Produces: `TripGuideShelf = {status:'ready'|'partial';items:PublicGuideCard[]} | {status:'empty'|'unavailable';items:[]}`

- [ ] **Step 1: Write failing matcher tests**

Assert:

- exact destination UUID matches win;
- normalized city-label fallback works only when the destination UUID is absent;
- no fallback is used when a supplied destination UUID is present but unmatched;
- maximum three distinct guides;
- future, withdrawn, nonpublished, synthetic, malformed, orphaned-author and inactive-creator rows are excluded;
- a malformed row with other valid rows returns `partial`;
- an unavailable reader returns `unavailable`, not an empty result.

- [ ] **Step 2: Run and verify failure**

Run:

```powershell
Set-Location apps/journeys
node --experimental-strip-types --test tests/trip-guide-matches.test.mjs tests/trip-guide-matches-api.test.mjs
```

Expected: FAIL because the trip matcher and owner-scoped API do not exist.

- [ ] **Step 3: Implement exact matching and owner-only API**

First query:

```text
guides.status=eq.published
guides.destination_id=eq.<destination UUID>
guides.destination_id=not.is.null
```

Then apply current public-guide projection and active-author checks. If no destination UUID exists, perform one normalized city-label query against the already trusted trip-derived city. Apply stable ordering by destination match, `published_at desc`, then guide ID.

`GET /api/trips/[id]/matched-guides` authenticates the current owner, reads that trip server-side, and never accepts a caller-supplied destination.

`GET /api/public-guides/matched?destinationId=<uuid>` supports device-only trips. It accepts exactly one bounded destination UUID, performs only the exact-destination public read and returns no creator-private data.

- [ ] **Step 4: Run matcher and API tests**

Run the Step 2 command.

Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add apps/journeys/lib/seo/public-guides.ts apps/journeys/lib/seo/trip-guide-matches.ts "apps/journeys/app/api/trips/[id]/matched-guides/route.ts" apps/journeys/app/api/public-guides/matched/route.ts apps/journeys/tests/trip-guide-matches.test.mjs apps/journeys/tests/trip-guide-matches-api.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "add owner-scoped trip guide matching"
```

---

### Task 7: Add the saved-trip guide shelf and booking handoff

**Files:**
- Create: `apps/journeys/app/travel/TripIntentGuides.tsx`
- Create: `apps/journeys/app/travel/trip-intent-guides.module.css`
- Modify: `apps/journeys/app/travel/TripWorkspace.tsx`
- Modify: `apps/journeys/app/travel/GuideWorkspace.tsx`
- Modify: `apps/journeys/app/travel/BookingRequestPanel.tsx`
- Test: `apps/journeys/tests/trip-intent-guides.test.mjs`
- Test: `apps/journeys/tests/e2e/trip-intent-loop.spec.ts`
- Modify: `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Consumes: `TripGuideShelf`, journey-flow client and existing guide/bookmark/booking actions
- Produces: `<TripIntentGuides tripId={string} locale={PublicLanguage} deviceOnly={boolean} />`
- Produces guide links with an accessible **Open matching guide** name and booking copy **Check dates and request this trip**

- [ ] **Step 1: Write failing component and browser tests**

Assert English and Hong Kong Chinese states:

- ready shelf renders at most three cards with creator attribution;
- `empty`, `partial`, `unavailable` and retry states are explicit;
- device trips use the device-only label;
- account and device trip labels cannot appear together;
- guide links open the canonical guide route;
- **Check dates and request this trip** appears only when the booking request panel is available;
- opening a guide records one stage even after a click retry.

Browser coverage uses widths `320`, `390`, `768`, `1280`, keyboard-only navigation and no horizontal overflow.

- [ ] **Step 2: Run component test and verify failure**

Run:

```powershell
Set-Location apps/journeys
node --experimental-strip-types --test tests/trip-intent-guides.test.mjs
```

Expected: FAIL because the shelf component does not exist.

- [ ] **Step 3: Implement the shelf**

Render after a confirmed saved trip. Use a localized heading, original creator attribution and no unrelated substitution. Add explicit state-specific copy and one retry action. Device-only rendering uses the destination from the local draft and never calls the owner-only API.

On guide click, record `matched_guide_opened` with the public guide ID. On the guide page, retain the active flow for bookmark and booking request completion.

- [ ] **Step 4: Run component and real-browser tests**

Run Step 2, then:

```powershell
npm exec playwright test -- --config=playwright.public-entry.config.ts tests/e2e/trip-intent-loop.spec.ts
```

Expected: PASS at all specified widths with zero page errors.

- [ ] **Step 5: Commit**

```powershell
git add apps/journeys/app/travel/TripIntentGuides.tsx apps/journeys/app/travel/trip-intent-guides.module.css apps/journeys/app/travel/TripWorkspace.tsx apps/journeys/app/travel/GuideWorkspace.tsx apps/journeys/app/travel/BookingRequestPanel.tsx apps/journeys/tests/trip-intent-guides.test.mjs apps/journeys/tests/e2e/trip-intent-loop.spec.ts apps/journeys/scripts/source-manifest.json
git commit -m "add matching guides to saved trips"
```

---

### Task 8: Add the private Operations funnel

**Files:**
- Create: `apps/journeys/lib/journey-flow/report.ts`
- Create: `apps/journeys/app/api/ops/discovery/trip-intent/route.ts`
- Create: `apps/journeys/app/[locale]/ops/discovery/TripIntentReport.tsx`
- Modify: `apps/journeys/app/[locale]/ops/discovery/page.tsx`
- Modify: `apps/journeys/app/[locale]/ops/discovery/ReportView.tsx`
- Modify: `apps/journeys/app/[locale]/ops/discovery/discovery.module.css`
- Test: `apps/journeys/tests/journey-flow-report.test.mjs`
- Test: `apps/journeys/tests/journey-flow-report-api.test.mjs`
- Test: `apps/journeys/tests/integration/journey-flow-report.test.mjs`

**Interfaces:**
- Produces: `JourneyFlowReport = {from,to,cohortComplete,stages:{stage,flows}[],bySource,bySurface,byLocale,byContent,topGuides}`
- Produces: `parseJourneyFlowReport(value: unknown): JourneyFlowReport | null`
- Produces: `getJourneyFlowReport(days: 7 | 28, day?: string): Promise<JourneyFlowReport | null>`

- [ ] **Step 1: Write failing report tests**

Assert:

- only completed seven-day cohorts produce rates;
- 28-day event counts remain visible while 28-day rates stay `null` until mature;
- distinct flows count stages once;
- guide-level event counts retain public guide IDs;
- non-Ops roles receive 403;
- malformed, negative, duplicate and unsupported dimensions are rejected;
- no flow digest, trip ID or actor ID appears in the API response.

- [ ] **Step 2: Run and verify failure**

Run:

```powershell
Set-Location apps/journeys
node --experimental-strip-types --test tests/journey-flow-report.test.mjs tests/journey-flow-report-api.test.mjs
```

Expected: FAIL because the aggregate RPC, parser and API do not exist.

- [ ] **Step 3: Implement the aggregate and UI**

Add an Ops-only RPC that groups by fixed stage and dimensions, counts distinct flow digests, and never returns those digests. The API validates `days=7|28`, uses the existing Ops authorization context, and maps to `JourneyFlowReport`.

The UI renders:

- seven-day completed cohort and rates;
- 28-day stage counts with explicit incomplete-lookahead labels;
- source, surface, locale and city breakdowns;
- top guide opens, bookmarks and booking requests;
- consent coverage unknown and measurement unavailable states.

- [ ] **Step 4: Run unit and isolated database tests**

Run Step 2, then:

```powershell
node --experimental-strip-types --test tests/integration/journey-flow-report.test.mjs
```

Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add apps/journeys/lib/journey-flow/report.ts apps/journeys/app/api/ops/discovery/trip-intent/route.ts "apps/journeys/app/[locale]/ops/discovery/TripIntentReport.tsx" "apps/journeys/app/[locale]/ops/discovery/page.tsx" "apps/journeys/app/[locale]/ops/discovery/ReportView.tsx" "apps/journeys/app/[locale]/ops/discovery/discovery.module.css" apps/journeys/tests/journey-flow-report.test.mjs apps/journeys/tests/journey-flow-report-api.test.mjs apps/journeys/tests/integration/journey-flow-report.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "report the measured trip intent funnel"
```

---

### Task 9: Whole-flow acceptance and release

**Files:**
- Modify: `apps/journeys/tests/e2e/trip-intent-loop.spec.ts`
- Modify: `apps/journeys/tests/legacy-equivalents.test.mjs`
- Modify: `apps/journeys/scripts/source-manifest.json`
- Create: private release evidence outside tracked source

**Interfaces:**
- Consumes every prior task
- Produces one exact-SHA acceptance result for public context, account trip, matching guide, bookmark, return and booking request

- [ ] **Step 1: Add end-to-end acceptance cases**

Add signed-out and signed-in scenarios:

- answer to Studio to account trip to guide to bookmark;
- place to Studio to device trip and guide shelf;
- return after a controlled 24-hour clock;
- booking request success and measurement failure isolation;
- account switch and consent withdrawal;
- duplicate submit and lost acknowledgement recovery.

Use owned fixture accounts, guides and destinations. Clean all fixture rows.

- [ ] **Step 2: Run the entire Journeys test suite**

Run:

```powershell
Set-Location apps/journeys
npm test
npm run typecheck
npx eslint .
npm run build
```

Expected: all tests PASS with only documented existing skips, typecheck and lint PASS, production build PASS.

- [ ] **Step 3: Run connected and browser acceptance**

Run the repository CI-equivalent commands in `../.github/workflows/journeys.yml`, including workspace fixtures, connected UAT, accessibility and operations-performance profiles.

Expected: every applicable job PASS. Record skips and NOT_RUN separately.

- [ ] **Step 4: Verify public invariants**

Before deployment and on the production candidate:

- the sitemap URL set and language alternates remain unchanged;
- robots allowlist remains unchanged;
- no new unexpected indexable paths exist;
- existing places, readings, journeys homepage, Plan with Studio, sign-in, saved trip, guide, bookmark and booking request routes remain available;
- Kinnso.ai and Remix remain live;
- deployed source archive matches the release SHA.

- [ ] **Step 5: Stage and promote**

Create a Vercel production deployment with `autoAssignCustomDomains=false`. Verify the exact merged SHA, all feature flags, public pages, authenticated fixture flow and rollback target. Promote only after a clean whole-branch review.

- [ ] **Step 6: Commit**

```powershell
git add apps/journeys/tests/e2e/trip-intent-loop.spec.ts apps/journeys/tests/legacy-equivalents.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "verify the measured trip intent release"
```

## Self-Review

- Consent v2, seven-day retention, withdrawal cleanup and the no-consent experience are covered by Tasks 1 and 4.
- QID-to-destination resolution and failed-resolution behavior are covered by Task 2.
- Context handoff, device drafts and account trips are covered by Tasks 3 and 5.
- Per-bookmark, per-guide and per-booking deduplication are covered by Tasks 4 through 6.
- Exact guide matching and current publication checks are covered by Task 6.
- Same-browser return attribution and cross-device aggregate limits are covered by Tasks 5 and 7.
- The private funnel, cohort rules and Ops access are covered by Task 8.
- Public SEO, canonical, legacy-site and release invariants are covered by Task 9.
