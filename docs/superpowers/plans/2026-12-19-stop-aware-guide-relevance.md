# Stop-Aware Guide Relevance and Creator Coverage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Match saved trips to published guides by exact reviewed Place overlap, label destination matches as fallback, and show creators which reviewed starter stops their current draft covers.

**Architecture:** Preserve reviewed Place UUIDs on saved device stops and use the existing Place UUIDs on account trips and published guide stops. Add a read-only database function that returns eligible published guides ordered by distinct matched saved-Place count, then let `readTripGuideMatches` merge exact results above its existing destination/city fallback. Pass a server-validated starter projection into the client guide editor and compute private draft coverage in the browser.

**Tech Stack:** Journeys, Next.js, React, TypeScript, PostgreSQL/PostgREST, Node test runner, esbuild component harnesses, Playwright, local Supabase.

**Spec:** `docs/superpowers/specs/2026-12-19-stop-aware-guide-relevance-design.md`

## Global Constraints

- Work only in the isolated `codex/stop-aware-guide-relevance-design-20261219` worktree. Production promotion, hosted database changes, publishing a PR and merging remain separate decisions.
- Keep production promotion on hold. Signup stays disabled, the production traveller pilot stays closed and v2 tracking stays off. Both older sites stay live and the SEO migration stays on hold.
- Booking remains request-only. Payments, paid scans and automatic publishing stay off.
- Matching stays unavailable unless `KINNSO_TRIP_GUIDE_MATCHING_ENABLED=true` and the existing traveller trip-intent access mode permits it. Keep every closed, pilot, public and missing-mapping check unchanged.
- Add no route, public page, sitemap entry, robots rule, canonical, hreflang or structured-data change. Keep the exact 415-path sitemap boundary.
- Add no analytics event, counter or ranking log. Do not use trip notes, titles, dates, account identity, private drafts or prompt text in a public matching request.
- Exact overlap uses distinct reviewed Place UUIDs from confirmed saved stops and the current visible published guide version. Fallback cards must never claim saved-Place overlap.
- Creator coverage uses only the current private draft and the same server-validated starter inventory as the existing Studio shelf. It never edits the draft, changes publication readiness or appears on public pages.
- Preserve existing device drafts without Place IDs. Work from `apps/journeys` for application commands. Keep `scripts/source-manifest.json` current for new application/test files. Keep credentials and private evidence out of Git.

## Review Focus

1. A reordered unchanged starter stop must keep its reviewed Place while a renamed, new or duplicated line must not inherit a guessed Place. Task 1 pins this through the real save path.
2. Exact guide ordering must come from the full eligible published pool before the database result limit, not from reranking a recent candidate slice. Task 2 pins ordering, distinct overlap count and current-version visibility in the SQL fixture and matcher tests.
3. The public device request must exclude notes, trip title, dates, identity and account context, and the account endpoint must ignore caller-supplied Place IDs. Task 2 and Task 3 pin the body and owner-snapshot source.
4. An exact match, destination fallback and old response shape must be distinguishable, counted by distinct saved Places, and must not bypass closed access or existing retry behavior. Task 3 pins all three plus the confirmed-only refresh rule.
5. Creator coverage must remain private, local-only and non-blocking, including with duplicate draft stops, invalid IDs, unavailable inventory and signed-out viewers. Task 4 pins the pure calculation, component states and server page wiring.

---

### Task 1: Preserve reviewed Place identities on saved device stops

**Files:**
- Modify: `apps/journeys/lib/studio/starter-trip.ts`
- Modify: `apps/journeys/lib/studio/starter-trip-save.ts`
- Modify: `apps/journeys/lib/trips/guest-drafts.ts`
- Modify: `apps/journeys/tests/starter-trip.test.mjs`
- Modify: `apps/journeys/tests/guest-draft-recovery.test.mjs`
- Modify: `apps/journeys/tests/device-trip-editor.test.mjs`
- Modify: `apps/journeys/tests/guest-planner.test.mjs`
- Modify: `apps/journeys/tests/import-contract.test.mjs`

**Interfaces:**
- `StarterTripPreview.stops` becomes `{title: string; url: string; placeId: string}[]`, carrying the validated Place UUID for each ordered starter stop.
- `GuestTrip` stops gain optional `placeId?: string`. `guideDraft` copies a valid UUID from a published guide stop. `restorableDeviceDrafts` keeps a valid UUID in lowercase and omits invalid values without discarding the trip. Old records without the property stay valid.
- `reviewStarterTripSave` leaves the `/api/starter-trip` request body and digest unchanged. It assigns a preview Place ID to a submitted stop only when that stop's trimmed title appears exactly once in the reviewed preview and exactly once in the submitted list. Reordering unique unchanged titles moves the IDs with the titles. A changed, new or duplicated title receives no Place ID.

- [ ] **Step 1: Write failing starter identity and persistence tests**

In `tests/starter-trip.test.mjs`, update the preview shape assertion from `['title', 'url']` to `['placeId', 'title', 'url']` and assert each preview stop's `placeId` equals the corresponding `recipe.placeIds` entry. Assert `reviewStarterTripSave` keeps those IDs on:

```js
const saved = await reviewStarterTripSave(preview, {
  ...input,
  stops: [preview.stops[1].title, preview.stops[0].title],
}, async () => Response.json({ok: true}));
assert.deepEqual(saved.draft.days[0].stops.map(stop => stop.placeId),
  [preview.stops[1].placeId, preview.stops[0].placeId]);
```

Add cases where one title is renamed or a reviewed title is duplicated, and assert those affected stops have no `placeId` property. The request body to `/api/starter-trip` must remain exactly `{starter, lang, digest}`.

In `tests/guest-draft-recovery.test.mjs` and `tests/device-trip-editor.test.mjs`, assert valid mixed-case UUIDs normalize to lowercase, invalid IDs are omitted without dropping the stop or trip, old no-ID drafts still restore, and moving/reordering stops preserves IDs while adding a stop leaves its ID absent. In `tests/guest-planner.test.mjs`, assert editing a saved stop title retains that stop's `placeId`, and saving a new stop writes no `placeId`.

In `tests/import-contract.test.mjs`, preview a device draft containing a stop `placeId` and assert the import payload has no `placeId` field.

- [ ] **Step 2: Run the focused tests and confirm they fail**

Run from `apps/journeys`:

`node --experimental-strip-types --test tests/starter-trip.test.mjs tests/guest-draft-recovery.test.mjs tests/device-trip-editor.test.mjs tests/guest-planner.test.mjs tests/import-contract.test.mjs`

Expected: FAIL because preview stops and device stops do not carry `placeId`.

- [ ] **Step 3: Implement optional Place identity preservation**

In `starter-trip.ts`, include each validated `WorldPlace.id` in the ordered preview stop. Leave the digest input unchanged.

In `starter-trip-save.ts`, compute counts of trimmed titles from `preview.stops` and `input.stops`, then attach each reviewed `placeId` only to a current stop that matches one preview title and appears once in each list. Preserve all existing `prepareManualTripDraft`, source-credit, guide-context, presentation-language and API recheck behavior.

In `guest-drafts.ts`, add optional `placeId` to the stop type. In `guideDraft`, copy a valid non-null `stop.placeId` in lowercase. In `restorableDeviceDrafts`, normalize valid stop `placeId` values and omit invalid ones while preserving the rest of the restored stop. Do not add `placeId` to `ImportPayload` or any account import object.

The device editor's existing spread/copy operations then keep `placeId` through reordering and moving. Its title edit and newly added stops must preserve the rules pinned in the tests.

- [ ] **Step 4: Run the focused tests and confirm they pass**

Run:

`node --experimental-strip-types --test tests/starter-trip.test.mjs tests/guest-draft-recovery.test.mjs tests/device-trip-editor.test.mjs tests/guest-planner.test.mjs tests/import-contract.test.mjs`

Expected: PASS.

- [ ] **Step 5: Run type checking and commit**

Run: `npm run typecheck`

Expected: PASS.

```bash
git add apps/journeys/lib/studio/starter-trip.ts apps/journeys/lib/studio/starter-trip-save.ts apps/journeys/lib/trips/guest-drafts.ts apps/journeys/tests/starter-trip.test.mjs apps/journeys/tests/guest-draft-recovery.test.mjs apps/journeys/tests/device-trip-editor.test.mjs apps/journeys/tests/guest-planner.test.mjs apps/journeys/tests/import-contract.test.mjs
git commit -m "Preserve reviewed places on saved starter stops"
```

---

### Task 2: Stop-aware matching read model and API inputs

**Files:**
- Create: `supabase/migrations/20261219090000_kinnso_trip_guide_places.sql`
- Create: `apps/journeys/lib/trips/match-place-ids.ts`
- Create: `apps/journeys/tests/match-place-ids.test.mjs`
- Modify: `apps/journeys/lib/seo/trip-guide-matches.ts`
- Modify: `apps/journeys/app/api/public-guides/matched/route.ts`
- Modify: `apps/journeys/app/api/trips/[id]/matched-guides/route.ts`
- Modify: `apps/journeys/tests/trip-guide-matches.test.mjs`
- Modify: `apps/journeys/tests/trip-guide-matches-api.test.mjs`
- Modify: `apps/journeys/tests/traveller-pilot-access.test.mjs`
- Modify: `supabase/tests/trip_guide_matches.sql`
- Modify: `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- `lib/trips/match-place-ids.ts` exports `MAX_GUIDE_MATCH_PLACE_IDS = 200`, `parseGuideMatchPlaceIds(value: unknown): string[] | null`, and `tripGuideMatchPlaceIds(trip: unknown): string[]`. The parser accepts only an array with no more than 200 canonical UUID strings, lowercases, deduplicates and sorts them. The trip extractor gathers valid non-null stop `placeId`s from `days[].stops[]` and returns an empty array for malformed input.
- `TripGuideMatch` is `{kind: 'saved_places'; matchedPlaceIds: string[]} | {kind: 'destination'; matchedPlaceIds: []}`. `TripGuideShelf` items become `PublicGuideCard & {match: TripGuideMatch}` while its status union stays the same.
- `readTripGuideMatches(destinationId, cityLabel, env, transport = fetch, savedPlaceIds: readonly string[] = [])` keeps existing fallback behavior when no valid saved Place IDs exist.
- `public.kinnso_trip_guides_by_places(p_place_ids uuid[], p_limit integer)` returns eligible current public guide card rows plus `matched_place_ids uuid[]` and the integer `version` of the latest-version row that supplied the overlap, sorted by distinct match count, publication time and guide ID, and limited in the database. It returns no rows for null/empty or over-200 IDs or an invalid limit.
- `readTripGuideMatches` requires a valid ranked `version` on every exact RPC row, passes it into the card candidate, and compares it with the version returned by `readPublicGuide` during anonymous revalidation. A version mismatch, missing/non-itinerary public shape, or matched-ID containment failure rejects the exact candidate as malformed.

- [ ] **Step 1: Write failing parser, matcher, API and SQL tests**

Create `tests/match-place-ids.test.mjs` for the parser and trip extractor:

```js
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
assert.deepEqual(parseGuideMatchPlaceIds([B, A, A]), [A, B].sort());
assert.equal(parseGuideMatchPlaceIds(['not-a-uuid']), null);
assert.equal(parseGuideMatchPlaceIds(Array(201).fill(A)), null);
assert.deepEqual(tripGuideMatchPlaceIds({days: [{stops: [{placeId: B}, {placeId: null}, {placeId: B}]}]}), [B]);
assert.deepEqual(tripGuideMatchPlaceIds({days: 'invalid'}), []);
```

In `tests/trip-guide-matches.test.mjs`, extend the backend mock for the exact RPC and assert:

- With saved IDs, the exact RPC receives `{p_place_ids: [...], p_limit: 25}` and its rows keep database order, match kind `saved_places` and validated matched UUIDs.
- Exact cards fill up to three slots before fallback. Fallback calls the existing destination/city query, excludes every guide ID returned by the exact ranking path (including rejected or racing candidates), and receives `{kind: 'destination', matchedPlaceIds: []}`.
- No fallback query is made when three valid exact cards are available.
- An exact RPC failure returns `unavailable` with no fallback call. A fallback failure after valid exact cards returns `partial` with those cards. Malformed exact rows mark a surviving result `partial`.
- Exact rows are rejected when a matched ID is invalid or was not requested, when the ranked `version` is missing or invalid, when the anonymous DTO is missing or non-itinerary, or when the DTO version differs from the ranked version even if its stops still contain the old matched IDs. Existing creator, withdrawal, current-version, malformed-card, disabled-flag and city-fallback tests still pass with the new item shape.

In `tests/trip-guide-matches-api.test.mjs`, assert:

- `POST /api/public-guides/matched` requires exactly `{destinationId, cityId, placeIds}`, validates the UUID list, and sends only those public matching values to the matcher.
- The owner endpoint derives IDs from the owner-bound snapshot and ignores any caller-supplied `placeIds`. Its response contains exact match metadata when the snapshot has valid stop Place IDs.
- Closed modes, pilot authentication/membership, current mapping, unavailable reads and disabled matching keep their existing status and zero-read behavior for both GET and POST.

Extend `supabase/tests/trip_guide_matches.sql` with active Places and current published guide versions whose stops use them. As the anonymous role, assert the RPC returns only visible current guides, excludes draft/withdrawn/unpublished-version content, orders an older two-place overlap before a newer one-place overlap, keeps published-time then ID ties, returns the current ranked `version` including rows whose newest version changes the overlap, and returns no rows for empty, over-200 or invalid limits.

- [ ] **Step 2: Run the JS tests and SQL fixture, confirming they fail**

Run from `apps/journeys`:

`node --experimental-strip-types --test tests/match-place-ids.test.mjs tests/trip-guide-matches.test.mjs tests/trip-guide-matches-api.test.mjs tests/traveller-pilot-access.test.mjs`

Expected: FAIL because the parser, RPC call, POST body and match metadata do not exist.

On a verified disposable local database, apply the existing migrations and this new migration, then run `supabase/tests/trip_guide_matches.sql` with `psql -X -v ON_ERROR_STOP=1 -f`. Expected before implementation: undefined function. Do not run these writes against production or an unverified stack.

- [ ] **Step 3: Add the read-only database function**

Create `supabase/migrations/20261219090000_kinnso_trip_guide_places.sql` with `public.kinnso_trip_guides_by_places(p_place_ids uuid[], p_limit integer)` as a stable security-definer SQL function using an empty search path. It reads each guide's latest `guide_versions` row for the current visible published guide, intersects distinct valid stop `placeId` values with the requested list, returns that version's `version` alongside the matched IDs, and returns no duplicate guide rows. It applies the result bound after ordering by overlap count, `published_at desc nulls last` and `id asc`. Revoke from `public`, `anon` and `authenticated`, grant execute to `anon`, `authenticated` and `service_role`, and notify PostgREST to reload the schema.

Update the rollback-only SQL fixture with owned test rows and anonymous assertions. No table, stored personal trip data or mutation is added.

- [ ] **Step 4: Implement the matcher and endpoint contracts**

Add `match-place-ids.ts` with the exact exported helpers. Refactor `readTripGuideMatches` so the optional saved Place IDs run the exact RPC first, require and validate the ranked `version` and match metadata on every exact row, reserve exact-result guide IDs before row validation so uncertain candidates cannot reappear as fallback, validate creator status and public guide readability, and preserve database order. During anonymous revalidation, reject a missing/non-itinerary public shape or any ranked-version mismatch as malformed while retaining matched-ID containment as defense in depth. Fill remaining shelf capacity from the existing destination/city path with fallback metadata, excluding every exact-result ID. Apply the status rules pinned in Step 1. Client compatibility for the intentionally supported legacy response missing `match` metadata remains destination fallback; the final public response always includes explicit match metadata for both kinds.

In `app/api/public-guides/matched/route.ts`, keep the existing GET contract and fallback response metadata. Add POST with the exact three-key JSON body, bounded JSON reading and `parseGuideMatchPlaceIds`. Factor the shared mode/authentication/mapping resolution so GET and POST execute the same closed, pilot, public and unavailable checks before any guide read. In `app/api/trips/[id]/matched-guides/route.ts`, derive `tripGuideMatchPlaceIds(trip)` from the owner RPC snapshot and pass it to the matcher.

- [ ] **Step 5: Run the focused tests and confirm they pass**

Run:

`node --experimental-strip-types --test tests/match-place-ids.test.mjs tests/trip-guide-matches.test.mjs tests/trip-guide-matches-api.test.mjs tests/traveller-pilot-access.test.mjs`

Expected: PASS.

Re-run the rollback SQL fixture on the verified disposable database. Expected: PASS.

- [ ] **Step 6: Run type checking and commit**

Run: `npm run typecheck`

Expected: PASS.

```bash
git add supabase/migrations/20261219090000_kinnso_trip_guide_places.sql apps/journeys/lib/trips/match-place-ids.ts apps/journeys/tests/match-place-ids.test.mjs apps/journeys/lib/seo/trip-guide-matches.ts apps/journeys/app/api/public-guides/matched/route.ts apps/journeys/app/api/trips/[id]/matched-guides/route.ts apps/journeys/tests/trip-guide-matches.test.mjs apps/journeys/tests/trip-guide-matches-api.test.mjs apps/journeys/tests/traveller-pilot-access.test.mjs supabase/tests/trip_guide_matches.sql apps/journeys/scripts/source-manifest.json
git commit -m "Add reviewed-place guide matching"
```

---

### Task 3: Traveller shelf integration and match labels

**Files:**
- Modify: `apps/journeys/app/travel/TripIntentGuides.tsx`
- Modify: `apps/journeys/app/travel/trip-intent-guides.module.css`
- Modify: `apps/journeys/app/travel/GuestPlanner.tsx`
- Modify: `apps/journeys/app/travel/TripWorkspace.tsx`
- Modify: `apps/journeys/app/travel/ui.tsx`
- Modify: `apps/journeys/app/travel/Workbench.tsx`
- Modify: `apps/journeys/app/[locale]/[[...route]]/page.tsx`
- Modify: `apps/journeys/tests/trip-intent-guides.test.mjs`
- Modify: `apps/journeys/tests/guest-planner.test.mjs`
- Modify: `apps/journeys/tests/pilot-page-entry.test.mjs`

**Interfaces:**
- `TripIntentGuides` accepts optional `savedPlaceIds?: readonly string[]` and optional `tripIntentMode?: 'closed' | 'pilot' | 'public'`. The server derives the mode with `travellerTripIntentMode(process.env)` in `page.tsx`, passes it through `Workbench`'s `AppContext`, and `GuestPlanner` forwards it to every device shelf. Explicit `public` device GET and POST requests use `credentials: 'omit'` and omit `X-Kinnso-Intent-Actor`; explicit `pilot` device requests keep same-origin session credentials and the actor header; account shelves always keep same-origin credentials and the actor header. `TripWorkspace` passes the shell mode to the account shelf and the explicit mode participates in its scope, so a shell-mode refresh invalidates cards without changing account transport. Closed modes remain denied by the server gates, the UI mode is not an authorization boundary, and isolated legacy fixtures without context or an explicit mode retain the prior transport.
- For device shelves with at least one valid saved Place ID, `TripIntentGuides` sends `POST /api/public-guides/matched` with `{destinationId, cityId, placeIds}` and no query string. A missing or empty list retains the existing GET fallback request, so manual trips and existing isolated callers remain compatible. Account requests remain `GET /api/trips/:id/matched-guides`.
- The normalized saved-Place set and explicit mode participate in the shelf scope, so a confirmed save that changes Places or a shell-mode change reloads while unchanged props and unsaved edits do not. The date-hint getter remains separate and only reads confirmed dates on committed navigation.
- The shelf validates `match` metadata, defaults a missing legacy metadata field to destination fallback, and groups exact cards before fallback cards. When both exist it inserts `Other guides for this destination` / `此目的地的其他攻略` / `この目的地のほかのガイド` between the groups.
- Exact cards display localized count copy derived from the intersection with distinct saved IDs. Destination cards display `Destination match · Check its stops` / `目的地相符 · 請核對站點` / `目的地の一致・立ち寄り先を確認してください`. Explicit `saved_places` metadata is accepted only when every matched ID belongs to the supplied confirmed saved set; zero-overlap or mismatched exact metadata drops the card, marks a response with any dropped candidate `partial`, and never displays destination wording. If no valid cards remain, the shelf shows `partial` with retry or `unavailable`.
- `GuestPlanner` tracks the last confirmed saved copy's Place IDs. Unsaved edits do not change the shelf prop. A confirmed save, explicit resume or deletion of the active copy updates it. `TripWorkspace` passes `tripGuideMatchPlaceIds(trip)` and the shell's optional `tripIntentMode` for the owner-bound account shelf.

- [ ] **Step 1: Write failing shelf, grouping and confirmed-ID tests**

In `tests/trip-intent-guides.test.mjs`, add exact and fallback fixtures and assert:

```js
assert.deepEqual(calls, ['/api/public-guides/matched']);
assert.deepEqual(JSON.parse(requests[0].init.body), {destinationId, cityId: 'Q1490', placeIds: [placeA, placeB]});
assert.equal(requests[0].init.method, 'POST');
assert.ok(text.includes('Covers 2 of your 3 saved places'));
assert.ok(text.includes('Destination match · Check its stops'));
```

Assert exact cards render before the `Other guides for this destination` heading and fallback cards, duplicate saved IDs count once, and explicit `saved_places` metadata with zero local overlap or any matched ID outside the supplied saved set is rejected rather than shown with destination wording. Cover partially mismatched metadata with a valid fallback or exact survivor, all candidates invalid yielding `partial` with retry and no destination label, and rendered or in-flight responses from an older saved-Place set not rendering under the new set. Add the equivalent Hong Kong Chinese and Japanese assertions. Assert a missing legacy `match` field is treated as destination fallback, malformed match metadata is rejected/partial, and a changed `savedPlaceIds` prop triggers a new POST while unchanged IDs do not. Add explicit public device GET/POST and pilot device GET/POST transport assertions (credentials and actor header), confirm account shelves remain same-origin and actor-bound, cover actor changes and access denials, and keep legacy caller compatibility. Keep the existing retry, denial, actor-change, date-hint and legacy GET tests, and assert `page.tsx` → `Workbench`/`AppContext` → `GuestPlanner` mode handoff in `pilot-page-entry.test.mjs` and `guest-planner.test.mjs`.

In `tests/guest-planner.test.mjs`, update the shelf helper to include `savedPlaceIds`. Add a test that changing a stop title before a confirmed save does not change the shelf prop, then after save readback it changes to the saved copy's IDs. Assert resuming another saved copy replaces the IDs and deleting the active copy clears them.

- [ ] **Step 2: Run the focused tests and confirm they fail**

Run from `apps/journeys`:

`node --experimental-strip-types --test tests/trip-intent-guides.test.mjs tests/guest-planner.test.mjs`

Expected: FAIL because `savedPlaceIds`, match labels and POST requests do not exist.

- [ ] **Step 3: Integrate confirmed IDs and POST matching in the shelf**

In `page.tsx`, derive `travellerTripIntentMode(process.env)` and pass it to both `Workbench` call sites; expose it through `AppContext` in `Workbench.tsx` and add the optional mode field to `ui.tsx`. In `TripIntentGuides.tsx`, add `savedPlaceIds` and optional `tripIntentMode` props with normalized place/mode scope. Build the POST request for device shelves with at least one valid saved ID, keeping `cache: 'no-store'` and redirect error. For device transport, explicit `public` and `closed` modes omit browser credentials (`credentials: 'omit'`) and omit the actor header, explicit `pilot` mode keeps same-origin credentials and the actor header, and legacy callers without a mode retain the previous same-origin and actor behavior. Account shelves always keep same-origin credentials and the actor header, and include the explicit mode in their scope so a mode change invalidates cards and reloads. Keep the existing GET path for device callers without valid saved IDs and for account trips. Validate returned match metadata against the supplied saved Place set in `readShelf`, rejecting explicit `saved_places` metadata with zero overlap or any ID outside the set so rejected cards surface `partial`/`unavailable` and never fallback wording, and compute counts from the supplied saved Place set. Render exact and destination card groups using one card renderer so guide links, attribution, guarded navigation and date hints remain identical. Add the localized exact-count, fallback and separator copy for English, Hong Kong Chinese and Japanese, plus reusable label helpers.

In `GuestPlanner.tsx`, import `tripGuideMatchPlaceIds`, initialize confirmed IDs from `initialDraft`, and update the state only on explicit resume, confirmed readback save and deletion of the active copy. Pass the state and the shell's optional `tripIntentMode` to every device `TripIntentGuides` render, omitting the mode when an isolated legacy context does not provide it. In `TripWorkspace.tsx`, pass `tripGuideMatchPlaceIds(trip)` and the shell's optional `tripIntentMode` to the account shelf.

Add readable styling in `trip-intent-guides.module.css` for the match line and subgroup heading. Keep card and link sizes, wrapping and focus behavior.

- [ ] **Step 4: Run the focused tests and confirm they pass**

Run:

`node --experimental-strip-types --test tests/trip-intent-guides.test.mjs tests/guest-planner.test.mjs`

Expected: PASS.

- [ ] **Step 5: Run type checking and commit**

Run: `npm run typecheck`

Expected: PASS.

```bash
git add apps/journeys/app/travel/TripIntentGuides.tsx apps/journeys/app/travel/trip-intent-guides.module.css apps/journeys/app/travel/GuestPlanner.tsx apps/journeys/app/travel/TripWorkspace.tsx apps/journeys/app/travel/ui.tsx apps/journeys/app/travel/Workbench.tsx apps/journeys/app/[locale]/[[...route]]/page.tsx apps/journeys/tests/trip-intent-guides.test.mjs apps/journeys/tests/guest-planner.test.mjs apps/journeys/tests/pilot-page-entry.test.mjs
git commit -m "Show saved-place and destination guide matches"
```

---

### Task 4: Private creator starter coverage in Studio

**Files:**
- Create: `apps/journeys/lib/studio/starter-coverage.ts`
- Create: `apps/journeys/app/travel/StarterCoverage.tsx`
- Create: `apps/journeys/app/travel/starter-coverage.module.css`
- Create: `apps/journeys/tests/starter-coverage.test.mjs`
- Create: `apps/journeys/tests/starter-coverage-ui.test.mjs`
- Modify: `apps/journeys/app/[locale]/[[...route]]/StarterShelf.tsx`
- Modify: `apps/journeys/app/[locale]/[[...route]]/page.tsx`
- Modify: `apps/journeys/app/travel/Workbench.tsx`
- Modify: `apps/journeys/app/travel/CreatorWorkspace.tsx`
- Modify: `apps/journeys/tests/creator-starter-shelf.test.mjs`
- Modify: `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- `lib/studio/starter-coverage.ts` exports `StarterCoverageRoute = {key: string; locale: PublicLanguage; route: string; city: string; stops: {placeId: string; title: string}[]}` and `CoveredStarterRoute = {route: StarterCoverageRoute; matchedPlaceIds: string[]; coveredStopCount: number; totalStopCount: number}`. `reviewedStarterCoverage(routes: readonly StarterCoverageRoute[], payload: Pick<DraftPayload, 'content'>): CoveredStarterRoute[]` returns only routes with at least one distinct valid Place overlap in the input route order and never mutates either input.
- `readStarterCoverageRoutes(): Promise<StarterCoverageRoute[] | undefined>` exported from server-only `StarterShelf.tsx` reads the same four starter inventories as the existing shelf and returns the ordered route projection only when all inventories are available.
- `StarterCoverage` takes `{routes?: readonly StarterCoverageRoute[]; payload: DraftPayload}`. It renders nothing when `routes` is undefined.

- [ ] **Step 1: Write failing pure, component and page-wiring tests**

In `tests/starter-coverage.test.mjs`, assert:

```js
assert.deepEqual(reviewedStarterCoverage(routes, payload), [{
  route: routes[0],
  matchedPlaceIds: [placeA],
  coveredStopCount: 1,
  totalStopCount: 2,
}]);
```

Include reordered days, duplicate draft stops using the same Place, null/invalid `placeId`s, a draft matching no route, a route with duplicate stop IDs, empty routes/payload and order preservation. Assert inputs are unchanged.

In `tests/starter-coverage-ui.test.mjs`, render `StarterCoverage` in English and Hong Kong Chinese. Assert the panel appears only when routes are supplied, shows the route title and `n of n` copy for partial/all coverage, shows the no-Places message for a draft with no valid IDs, shows the no-match message for unmatched Places, and adds no form controls, buttons, links or draft writes.

In `tests/creator-starter-shelf.test.mjs`, extend the server-page test to assert `readStarterCoverageRoutes` uses the same validators and returns undefined if any locale inventory is unavailable. Assert `page.tsx` passes a defined plain `starterCoverage` only to authenticated creator guide-editor routes (`studio/guides/new` and valid guide edit paths) in the connected account locales, and omits it for overview, other roles, demo and unavailable inventory. Update the isolated module mocks in this test for the new export.

- [ ] **Step 2: Run the focused tests and confirm they fail**

Run from `apps/journeys`:

`node --experimental-strip-types --test tests/starter-coverage.test.mjs tests/starter-coverage-ui.test.mjs tests/creator-starter-shelf.test.mjs`

Expected: FAIL because the coverage helpers, component and page prop do not exist.

- [ ] **Step 3: Add the pure coverage projection and server loader**

Implement `starter-coverage.ts` with distinct valid UUID selection and route-order preservation. In `StarterShelf.tsx`, factor the ordered validated inventory read shared by `renderStarterShelf` and new `readStarterCoverageRoutes`, returning only serializable public starter keys, locales, route/city titles and ordered `{placeId, title}` stops. Keep current shelf rendering and no-JavaScript behavior unchanged.

In `page.tsx`, gate the coverage prop with the same authenticated creator/account capability conditions used for the Studio shelf and only the guide editor routes. Pass it through `Workbench` and `CreatorWorkspace` as optional `starterCoverage` into `CreatorEditor`.

- [ ] **Step 4: Add the private coverage panel**

Create `StarterCoverage.tsx` and its CSS module. Compute coverage from the current `payload.content.days[].stops[]` on render using `reviewedStarterCoverage`. Render a labelled section with the `Reviewed starter coverage` / `已核對起步路線涵蓋` heading, the explanation that it does not change the guide or publication readiness, either the no-Places or no-match message, or the ordered covered-route list. Use the route title and count text. Add no controls and perform no callback or network action.

In `CreatorWorkspace.tsx`, accept optional `starterCoverage` and pass it only to `CreatorEditor`. Render the panel after the editor's introductory copy when the prop is defined. Preserve editor state, validation, save, publish, recovery and confirmation behavior unchanged.

- [ ] **Step 5: Run the focused tests and confirm they pass**

Run:

`node --experimental-strip-types --test tests/starter-coverage.test.mjs tests/starter-coverage-ui.test.mjs tests/creator-starter-shelf.test.mjs`

Expected: PASS.

- [ ] **Step 6: Run type checking and commit**

Run: `npm run typecheck`

Expected: PASS.

```bash
git add apps/journeys/lib/studio/starter-coverage.ts apps/journeys/app/travel/StarterCoverage.tsx apps/journeys/app/travel/starter-coverage.module.css apps/journeys/tests/starter-coverage.test.mjs apps/journeys/tests/starter-coverage-ui.test.mjs apps/journeys/app/[locale]/[[...route]]/StarterShelf.tsx apps/journeys/app/[locale]/[[...route]]/page.tsx apps/journeys/app/travel/Workbench.tsx apps/journeys/app/travel/CreatorWorkspace.tsx apps/journeys/tests/creator-starter-shelf.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "Show private reviewed-starter coverage in Studio"
```

---

### Task 5: Connected, browser and boundary verification

**Files:**
- Modify: `apps/journeys/tests/e2e/studio-trip-draft.spec.ts`
- Modify: `apps/journeys/tests/e2e/creator-workspace.spec.ts`
- Modify: `apps/journeys/tests/e2e/helpers/connected-journey.ts`
- Modify: `apps/journeys/tests/e2e/helpers/connected-journey-browser.ts`
- Modify: `apps/journeys/tests/e2e/connected-journey.spec.ts`
- Modify: `apps/journeys/tests/e2e/helpers/traveller-pilot-fixture.ts` and `tests/e2e/traveller-pilot-connected.spec.ts` only where their existing device shelf request expectations need the POST body and match metadata

**Interfaces:**
- Consume Tasks 1–4's device stop IDs, POST shelf request/body, exact/fallback match metadata, grouping labels and `StarterCoverage` panel.
- Produce owned-browser and connected evidence for exact ordering, honest fallback, unsaved-versus-confirmed matching inputs and private creator coverage.

- [ ] **Step 1: Update browser mocks and add a focused device-shelf browser case**

In `studio-trip-draft.spec.ts`, update the public shelf response mock for saved starter trips to accept POST and return explicit exact and destination match metadata. Add a case using the saved Nara starter with mocked guide cards:

- Assert the device request body has only `destinationId`, `cityId` and the confirmed saved Place IDs, with no title, note, date or owner field.
- Render exact cards above the `Other guides for this destination` heading and destination cards below. Assert exact counts and fallback labels in English, and run at least one Japanese case for localized copy.
- Edit a stop without saving and assert no new shelf request changes the request Place IDs. Confirm save and assert the new confirmed IDs cause a new POST.
- Keep existing recovery, withdrawal, account-change, date-hint and no-write assertions.

Update `traveller-pilot-fixture.ts` and `traveller-pilot-connected.spec.ts` for the device shelf's POST shape when the saved trip carries reviewed IDs.

- [ ] **Step 2: Add creator coverage browser coverage**

In `creator-workspace.spec.ts`, add a connected-browser case on an authorized creator guide editor. Open a starter-backed new guide and assert `Reviewed starter coverage` lists the route with full reviewed-stop coverage. Add an unmatched Place or remove a matched stop and assert the count updates locally. Detach all Places and assert the no-Places message. Confirm the only network requests are existing editor/profile operations, no coverage endpoint exists, saving is not blocked, and a public guide view has no coverage panel.

- [ ] **Step 3: Extend the connected journey fixtures for exact and fallback order**

In `connected-journey.ts`, extend the published fixtures for Nara with an additional exact guide covering fewer saved Places and a same-destination fallback guide whose stop has no `placeId` (or another eligible no-overlap representation supported by the publication writer). Keep all guide IDs in cleanup and preserve existing full-guide, booking, withdrawal and identity behavior.

In `connected-journey-browser.ts` and `connected-journey.spec.ts`, assert the Nara shelf shows the higher-overlap exact guide first, then the lower-overlap exact guide, then the labelled destination fallback. Assert the exact/fallback copy, clicking, date transfer and no v2 writes still pass. Keep West Kowloon, Kuala Lumpur and closed-control journeys working with their existing scenarios.

- [ ] **Step 4: Run the full local verification**

Run from `apps/journeys`:

- `npm test`
- `npm run typecheck`
- `npm run build`

Expected: all Node tests pass, TypeScript passes and source packaging/production build passes.

Run the local browser suites:

- `node node_modules/@playwright/test/cli.js test --config=playwright.home.config.ts tests/e2e/studio-trip-draft.spec.ts`
- `node node_modules/@playwright/test/cli.js test --config=playwright.connected.config.ts tests/e2e/creator-workspace.spec.ts tests/e2e/traveller-pilot-connected.spec.ts`
- `node scripts/build-connected-local.mjs`
- `node node_modules/@playwright/test/cli.js test --config=playwright.connected-journey.config.ts`

Expected: all pass when a verified disposable target is available. If the connected target is unavailable, record the exact prerequisite gap and do not substitute a production run. Local Chromium substitution must also be recorded if the pinned browser is unavailable.

- [ ] **Step 5: Verify crawl and feature boundaries**

Run from `apps/journeys`:

`node --input-type=module -e "const {publicDiscoveryPaths}=await import('./tests/helpers/public-discovery-sitemap.mjs'); const paths=await publicDiscoveryPaths(false); if(paths.length!==415||new Set(paths).size!==415) throw Error('sitemap membership changed'); console.log(paths.length)"`

Expected: `415`.

Run:

`node --experimental-strip-types --test tests/discovery-index.test.mjs tests/editorial-starters.test.mjs tests/starter-trip.test.mjs tests/trip-intent-guides.test.mjs tests/booking-date-hint.test.mjs tests/journey-flow-events.test.mjs`

Expected: all pass. Inspect `git diff --name-only` for the branch to confirm only planned app, test, manifest and the single additive read-only migration changed. No deployment, capacity, signup, pilot, v2, payment or SEO migration configuration is altered.

- [ ] **Step 6: Commit acceptance-test additions**

```bash
git add apps/journeys/tests/e2e/studio-trip-draft.spec.ts apps/journeys/tests/e2e/creator-workspace.spec.ts apps/journeys/tests/e2e/helpers/connected-journey.ts apps/journeys/tests/e2e/helpers/connected-journey-browser.ts apps/journeys/tests/e2e/connected-journey.spec.ts apps/journeys/tests/e2e/helpers/traveller-pilot-fixture.ts apps/journeys/tests/e2e/traveller-pilot-connected.spec.ts
git commit -m "Verify exact and fallback guide relevance"
```

Omit unchanged paths from `git add`. Production promotion, hosted migration application, a PR and merge remain separate user decisions.
