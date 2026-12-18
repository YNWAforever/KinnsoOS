# Saved Starter Trip Guide Shelf Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show eligible published creator guides for a saved starter trip's destination, both immediately after saving and when the device draft is reopened.

**Architecture:** Add a separate device-only `guideContext` to manual `GuestTrip` drafts. On starter confirmation the server resolves the validated starter city to an approved destination and returns it. `GuestPlanner` passes that context to the existing device guide shelf with v2 measurement explicitly disabled; the existing access mode and matching endpoint remain authoritative.

**Tech Stack:** Next.js 16 App Router, React 19, Node test runner, Playwright, existing IndexedDB device-draft storage, existing guide-matching layer.

**Spec:** `docs/superpowers/specs/2026-12-18-guest-trip-guide-shelf-design.md`

## Global Constraints

- Baseline is local Stage C merge `a864bcf85`. Work stays on `codex/guest-trip-guide-shelf-design-20261218` until separate publication approval.
- No change to starter preview copy, ordered stops, directions, source credit, note behavior or save limits.
- No new public page, sitemap entry, robots rule, canonical or hreflang change.
- No new API route, database table, migration, MCP or catalogue change.
- No v2 event, journey-flow write, raw content, search term, visitor identifier or other new analytics.
- No new matching algorithm or shelf design; reuse the existing eligible-guide reader.
- No change to account trip import, account trip matching or account tracking.
- No booking form addition, payment, paid scan, creator publication or automatic action.
- No change to voluntary signup, the closed traveller pilot, Kinnso.ai, Remix or SEO migration.
- No production configuration change or deployment. `playwright.home.config.ts` changes are local browser-fixture settings only.

## Review Focus

- A confirmed starter whose city has no mapping, or whose mapping lookup fails, must still save the trip and simply have no shelf.
- Tampered device storage with an invalid `guideContext` must lose only the context, not the readable itinerary.
- Existing `tripIntent` device drafts must keep their measured shelf behavior, and starter-derived context must never trigger v2 writers even when the journey flag is on.
- A preview before confirmation, a draft without context, or a disabled matching flag must make no guide-shelf request.
- A closed or denied guide endpoint must hide the shelf; an empty allowed result must show the existing empty message and no guide links.

---

### Task 1: Device-only guide context on manual drafts

**Files:**
- Modify: `apps/journeys/lib/trips/guest-drafts.ts`
- Modify: `apps/journeys/lib/studio/manual-trip.ts`
- Test: `apps/journeys/tests/manual-trip.test.mjs`
- Test: `apps/journeys/tests/starter-trip.test.mjs`

**Interfaces:**
- Consumes: existing `uuid` validator in `apps/journeys/lib/api/validation.ts`.
- Produces:

```ts
export type GuideContext = { cityId: string; destinationId: string };
export function guideContextFields(value: unknown): Pick<GuestTrip, "guideContext">;
```

`GuestTrip` gains optional `guideContext?: GuideContext`. `ManualTripInput` gains optional `guideContext?: GuideContext`. `restorableDeviceDrafts` accepts `guideContext` only on manual drafts.

- [ ] **Step 1: Write failing storage tests in `tests/manual-trip.test.mjs`**

Use a valid context `{cityId: "Q169134", destinationId: "22222222-2222-4222-8222-222222222222"}`. Assert:

- A manual draft created with the context keeps that exact context through `restorableDeviceDrafts`, has no `tripIntent`, and has no top-level `destinationId`.
- An uppercase destination UUID is stored lowercase.
- Each invalid value is omitted while the trip still restores: missing field, extra field, non-object, `[]`, `null`, `"Q169134"`, `"q169134"`, `"Q0"`, `"Q1-extra"`, and a non-UUID destination.
- A non-manual `guideDraft(...)` carrying a forged `guideContext` restores without a `guideContext`.
- The existing `tripIntent` tests remain unchanged and pass.

In `tests/starter-trip.test.mjs`, take a saved starter-like manual draft with `guideContext`, apply `beginGuestTripEdit`, a stop move and `guestTripEditSnapshot`, and assert the context is unchanged. Confirm `previewLocalImport` output from that draft has no `guideContext` and no `tripIntent`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --experimental-strip-types --test tests/manual-trip.test.mjs tests/starter-trip.test.mjs`

Expected: FAIL because `guideContext` is not retained by manual preparation or recovery.

- [ ] **Step 3: Implement the type and validation**

In `guest-drafts.ts`, add `GuideContext` and `guideContextFields`. Accept only an object with exactly `cityId` and `destinationId`; `cityId` matches `/^Q[1-9][0-9]{0,10}$/`, and `destinationId` passes `uuid`, normalized with `toLowerCase()`. Any other value returns `{}`.

Add `...guideContextFields(row.guideContext)` only inside the manual branch of `restorableDeviceDrafts`. Do not alter `tripIntentDraftFields` or `previewLocalImport`.

In `manual-trip.ts`, add `guideContext?: GuideContext` to `ManualTripInput` and `...guideContextFields(input.guideContext)` to the returned manual draft. Keep all existing fields and limits unchanged.

- [ ] **Step 4: Run the tests to verify they pass**

Run the Task 1 command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- apps/journeys/lib/trips/guest-drafts.ts apps/journeys/lib/studio/manual-trip.ts apps/journeys/tests/manual-trip.test.mjs apps/journeys/tests/starter-trip.test.mjs
git commit -m "Store validated guide context on manual device drafts" -- apps/journeys/lib/trips/guest-drafts.ts apps/journeys/lib/studio/manual-trip.ts apps/journeys/tests/manual-trip.test.mjs apps/journeys/tests/starter-trip.test.mjs
```

### Task 2: Confirm a starter and return the reviewed destination

**Files:**
- Modify: `apps/journeys/lib/studio/starter-trip.ts`
- Modify: `apps/journeys/app/api/starter-trip/route.ts`
- Test: `apps/journeys/tests/starter-trip.test.mjs`

**Interfaces:**
- Consumes: `resolveDestinationIdForCityResult(cityId, env, transport)` from `apps/journeys/lib/seo/public-destinations.ts`.
- Produces: `StarterTripPreview.cityId: string`; successful `POST /api/starter-trip` responses `{ok: true, guideContext: {cityId: string, destinationId: string} | null}`.

- [ ] **Step 1: Extend the failing preview and route tests**

In the all-nine preview test assert `preview.cityId` equals the selected places' shared `cityId` (`Q169134` for Nara).

In `starter trip recheck accepts only three review fields and never writes storage`, extend the mocked backend so `/rest/v1/kinnso_trip_destination_approvals` returns one row with a destination UUID. A successful 200 now expects `{ok:true, guideContext:{cityId:'Q169134', destinationId:'22222222-2222-4222-8222-222222222222'}}`. Count both the places request and the approvals request for confirmed saves; 400 and 409 still make no approvals request and 503 keeps `{ok:false,code:'unavailable'}`.

Add cases asserting the 200 body still carries only the three review fields, the approvals query uses `city_qid=eq.Q169134`, and an uppercase destination UUID is returned lowercase. Add separate successful saves where the approvals response is empty, has two rows, or rejects with a network error: each returns 200 with `{ok:true, guideContext:null}`. Request failures for a changed title or mapping failure never change the no-cookie, no-store and noindex headers.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --experimental-strip-types --test --test-name-pattern "starter trip recheck|all nine reviewed recipes" tests/starter-trip.test.mjs`

Expected: FAIL because the preview has no `cityId` and the 200 response has no `guideContext`.

- [ ] **Step 3: Return the optional mapping from confirmation**

In `starter-trip.ts`, derive `cityId` from `starter.stops[0].cityId` after inventory validation and include it in `StarterTripPreview`. Do not add it to the digest or change the preview copy.

In `route.ts`, only after digest validation succeeds, call `resolveDestinationIdForCityResult(result.preview.cityId, process.env, fetch)` inside a failure-safe path. When the status is `mapped`, return `guideContext: {cityId: result.preview.cityId, destinationId: result.destinationId.toLowerCase()}`. For `unmapped`, `unavailable` or a thrown lookup error return `guideContext: null`. Keep the existing 400, 409 and 503 bodies and headers. Do not change the accepted confirmation fields or write storage.

- [ ] **Step 4: Run the tests to verify they pass**

Run the Task 2 command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- apps/journeys/lib/studio/starter-trip.ts apps/journeys/app/api/starter-trip/route.ts apps/journeys/tests/starter-trip.test.mjs
git commit -m "Resolve reviewed destination on starter confirmation" -- apps/journeys/lib/studio/starter-trip.ts apps/journeys/app/api/starter-trip/route.ts apps/journeys/tests/starter-trip.test.mjs
```

### Task 3: Save the context and render the existing shelf without measurement

**Files:**
- Modify: `apps/journeys/lib/studio/starter-trip-save.ts`
- Modify: `apps/journeys/app/travel/GuestPlanner.tsx`
- Test: `apps/journeys/tests/starter-trip.test.mjs`
- Test: `apps/journeys/tests/guest-planner.test.mjs`

**Interfaces:**
- Consumes: Task 1 `guideContextFields` and Task 2 confirmation `guideContext`.
- Produces: saved starter `GuestTrip.guideContext`; `GuestPlanner` renders `TripIntentGuides` for either valid legacy trip-intent context or valid `guideContext` with `measurementEnabled: false` only for the latter.

- [ ] **Step 1: Add the failing save and render tests**

In `starter-trip.test.mjs`, return `{ok:true, guideContext:{cityId:'Q169134', destinationId:'22222222-2222-4222-8222-222222222222'}}` from the mocked recheck in a new test. Assert the draft has exactly that `guideContext`, still has no `tripIntent` or `destinationId`, and round-trips through `restorableDeviceDrafts`. Assert the request body still contains only `starter`, `lang`, `digest`. Add a case with a malformed response context and assert the draft saves without `guideContext`. Existing tests that mock `{ok:true}` without a context still expect no `guideContext`.

In `guest-planner.test.mjs`, add a manual `GuestTrip` with a UUID trip ID and valid `guideContext`. With `tripGuideMatchingEnabled` true, assert the rendered `TripIntentGuides` props are `{tripId, cityId:'Q169134', destinationId:'22222222-2222-4222-8222-222222222222', locale, measurementEnabled:false, deviceOnly:true}`. Assert no shelf is rendered when the flag is false or when a manual draft has no context. Update the existing confirmed `tripIntent` device test to expect its explicit `measurementEnabled:true`. Keep its `cityId`, `destinationId` and `deviceOnly` expectations.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --experimental-strip-types --test --test-name-pattern "starter trip local save|guide shelf" tests/starter-trip.test.mjs tests/guest-planner.test.mjs`

Expected: FAIL because the save ignores the response context and `GuestPlanner` does not render a shelf for it.

- [ ] **Step 3: Attach the confirmed context and pass the device shelf target**

In `starter-trip-save.ts`, read the successful response JSON. Pass the optional confirmed `guideContext` through `guideContextFields` and include it as `guideContext` when calling `prepareManualTripDraft`. A missing or invalid response context saves the trip without a context. Preserve the current failures for 409, 503, invalid input and overlong notes.

In `GuestPlanner.tsx`, derive shelf props from the saved draft. Existing `destinationId` plus `tripIntent.cityId` retains precedence and uses `measurementEnabled={journeyFlowEnabled}`. Otherwise a valid `guideContext` uses its city and destination with `measurementEnabled={false}`. Render the existing `TripIntentGuides` with that context and `deviceOnly` only when `tripGuideMatchingEnabled` is true. Pass the existing optional `actorId` and `locale` unchanged. Do not change `TripDraftHandoff`, `TripIntentGuides`, account import or any journey-flow writer.

- [ ] **Step 4: Run the focused tests to verify they pass**

Run the Task 3 command. Also run `node --experimental-strip-types --test tests/trip-intent-guides.test.mjs tests/trip-guide-matches-api.test.mjs`.

Expected: PASS, including the unchanged legacy trip-intent shelf tests.

- [ ] **Step 5: Commit**

```bash
git add -- apps/journeys/lib/studio/starter-trip-save.ts apps/journeys/app/travel/GuestPlanner.tsx apps/journeys/tests/starter-trip.test.mjs apps/journeys/tests/guest-planner.test.mjs
git commit -m "Show the existing guide shelf for saved starter trips" -- apps/journeys/lib/studio/starter-trip-save.ts apps/journeys/app/travel/GuestPlanner.tsx apps/journeys/tests/starter-trip.test.mjs apps/journeys/tests/guest-planner.test.mjs
```

### Task 4: Browser coverage and boundary verification

**Files:**
- Modify: `apps/journeys/playwright.home.config.ts`
- Modify: `apps/journeys/tests/e2e/studio-trip-draft.spec.ts`

**Interfaces:**
- Consumes: Task 2 confirmation response and Task 3 saved draft/shelf rendering.
- Produces: browser evidence that a saved starter shows the shelf immediately and after reopening, and keeps the empty and closed-result behavior.

- [ ] **Step 1: Add local-only matching configuration and browser tests**

Add `KINNSO_TRIP_GUIDE_MATCHING_ENABLED:'true'` only to the local Next `env` in `playwright.home.config.ts`. Do not change production configuration or workflow flags.

For both supported planner locales (`en` and `zh-HK`), add a Playwright test named `a confirmed Nara starter shows its device guide shelf after save and reopen without journey writes in <locale>`. Route `**/api/starter-trip` to return `{ok:true,guideContext:{cityId:'Q169134',destinationId:'22222222-2222-4222-8222-222222222222'}}` while asserting the posted body is exactly the three review fields. Route `**/api/public-guides/matched?**` to return one valid published guide card; capture and assert `cityId=Q169134` and the destination UUID. Seed the existing accepted analytics-consent keys used by the journey-flow browser test and record `/api/journey-flow` POSTs. Visit `/<locale>/workroom/plan?starter=nara-kofukuji-yakushiji-rail&lang=ja`, assert the shelf heading is absent before save and device storage is empty, confirm the localized device checkbox and save. Then assert the localized heading, guide link `/en/g/<uuid>` or `/zh-HK/g/<uuid>`, and creator attribution (`By @nara-creator` or `作者 @nara-creator`). Inspect IndexedDB to confirm `guideContext` exists and `tripIntent` and `destinationId` do not. Navigate to `/<locale>/trips`, preview and edit the saved draft using the existing localized controls, and assert the shelf appears again. Assert no `/api/journey-flow` POST occurred.

Add a second test in English using the same local routes but an empty shelf response. After saving, assert `No published guides match this destination yet.` appears and no guide link is rendered. Add a table-style case with a 403 matched-guides response asserting the shelf heading and links stay hidden. Do not use any hosted endpoint or seed data.

- [ ] **Step 2: Run the focused browser tests**

Run: `npm exec playwright test -- --config=playwright.home.config.ts --grep "Nara starter|empty guide|guide shelf"`

Expected: the new cases pass in Chromium. If the repository's pinned Chromium is unavailable locally, report that limitation without changing the test.

- [ ] **Step 3: Run the full home browser suite and the affected unit suites**

Run: `npm exec playwright test -- --config=playwright.home.config.ts`

Run: `node --experimental-strip-types --test tests/manual-trip.test.mjs tests/starter-trip.test.mjs tests/guest-planner.test.mjs tests/trip-intent-guides.test.mjs tests/trip-guide-matches-api.test.mjs tests/device-import-preview.test.mjs`

Run: `npm test` and `npm run build`

Run: `npm run typecheck`

Expected: all pass. Confirm the local-only matching flag does not change existing browser expectations; fix regressions in the test fixture without weakening existing assertions.

- [ ] **Step 4: Check the branch boundary**

Run: `git diff --check a864bcf85..HEAD` and `git diff --name-only a864bcf85..HEAD | Select-String -Pattern 'sitemap|robots|mcp|catalog|skill|\.sql$'`.

Expected: no whitespace errors, no changes outside the planned files, and no sitemap, robots, MCP, catalogue, skill or SQL files.

- [ ] **Step 5: Commit**

```bash
git add -- apps/journeys/playwright.home.config.ts apps/journeys/tests/e2e/studio-trip-draft.spec.ts
git commit -m "Verify saved starter guide shelf in local browser fixtures" -- apps/journeys/playwright.home.config.ts apps/journeys/tests/e2e/studio-trip-draft.spec.ts
```
