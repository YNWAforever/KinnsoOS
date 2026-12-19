# Japanese Traveller Continuity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a Japanese traveller plan, save and reopen a private starter trip in Japanese, and suggest the destination city's time zone.

**Architecture:** Keep the existing `/en` and `/zh-HK` account routes. Add the reviewed city time zone to the starter preview and store an optional Japanese presentation language on the device copy. Render Japanese labels only for that starter and that saved device trip. Sign-in, import confirmation, booking and creator Studio stay in the account language.

**Tech Stack:** Journeys, Next.js, TypeScript, Node test runner, Playwright Chromium, local Supabase.

**Spec:** `docs/superpowers/specs/2026-12-19-japanese-traveller-continuity-design.md`

## Global Constraints

- Work on `codex/ja-traveller-continuity-design-20261219` only. Keep production promotion, hosted SQL, both old sites and the SEO migration outside this work.
- Signup stays disabled, the traveller pilot stays closed, and v2 tracking stays off. Booking stays request-only. Payments, paid scans and automatic publishing stay off.
- Keep PR #152 separate. Do not change starter recipes, guide matching rules, booking submission or source credits.
- Leave the starter card button order unchanged. Planning stays the secondary card action in this phase.
- Japanese labels apply only when the validated starter language is `ja`, or when a saved device trip stores `presentationLocale: 'ja'`. English and Hong Kong Chinese labels stay as they are. Traditional Chinese starters keep the current Chinese fallback.
- A saved trip keeps its stored time zone. A blank manual itinerary with no starter keeps the device default.
- Work from `apps/journeys` for commands. Keep `scripts/source-manifest.json` current when a new source or test file is added.

## Review Focus

1. A device set to `Asia/Singapore` must still suggest `Asia/Tokyo` for a Nara starter. Task 1 pins this.
2. A time zone the traveller types before save must survive the later device-zone update. Task 1 pins this.
3. A trip saved before this change, with no presentation language, must still open with its stored time zone and the current account-language labels. Task 2 pins this.
4. An invalid presentation language must be ignored without discarding the trip. Task 2 pins this.
5. Opening a matching guide from a Japanese shelf must still carry saved dates, while the booking form stays in the account language. Task 2 pins this.

---

### Task 1: Destination time zone

**Files:**
- Create: `apps/journeys/lib/studio/planner-timezone.ts`
- Create: `apps/journeys/tests/planner-timezone.test.mjs`
- Modify: `apps/journeys/lib/studio/starter-trip.ts`
- Modify: `apps/journeys/app/workroom/TripDraftHandoff.tsx`
- Modify: `apps/journeys/tests/starter-trip.test.mjs`
- Modify: `apps/journeys/tests/e2e/studio-trip-draft.spec.ts`
- Modify: `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Consumes: `tripScheduleIssue(timezone, startDate)` from `lib/trips/input-validation.ts`, and the reviewed city record for `preview.cityId`.
- Produces: `StarterTripPreview.timezone: string`. Produces `plannerTimezone(destination: string, device: string): string`, which returns the destination zone when `tripScheduleIssue(destination, null)` is null, otherwise the device zone when that check is null, otherwise `UTC`.

- [ ] **Step 1: Write the failing time-zone tests**

In `tests/planner-timezone.test.mjs`, assert:

```js
assert.equal(plannerTimezone('Asia/Tokyo', 'Asia/Singapore'), 'Asia/Tokyo');
assert.equal(plannerTimezone('', 'Asia/Singapore'), 'Asia/Singapore');
assert.equal(plannerTimezone('Invalid/Nowhere', 'Also/Invalid'), 'UTC');
```

In `tests/starter-trip.test.mjs`, assert the ready Nara preview has `timezone === 'Asia/Tokyo'`, the Hong Kong preview has `timezone === 'Asia/Hong_Kong'`, and the Kuala Lumpur preview has `timezone === 'Asia/Kuala_Lumpur'`.

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `node --experimental-strip-types --test tests/planner-timezone.test.mjs tests/starter-trip.test.mjs`

Expected: FAIL because `plannerTimezone` and `preview.timezone` do not exist yet.

- [ ] **Step 3: Add the destination default**

Add `timezone` to `StarterTripPreview`. In `readStarterTrip`, set it from the reviewed city record when that zone passes `tripScheduleIssue`, otherwise set it to an empty string.

In `TripDraftHandoff`, initialize the time-zone field with `plannerTimezone(starterPreview?.timezone ?? '', 'UTC')`. Apply the device zone only when the starter has no usable destination zone and the traveller has not edited the field. Do not replace a destination default or a typed value.

- [ ] **Step 4: Run the unit tests and confirm they pass**

Run: `node --experimental-strip-types --test tests/planner-timezone.test.mjs tests/starter-trip.test.mjs`

Expected: PASS.

- [ ] **Step 5: Pin the browser default**

In `tests/e2e/studio-trip-draft.spec.ts`, add a Nara case with `timezoneId: 'Asia/Singapore'`. Open `/en/workroom/plan?starter=nara-kofukuji-yakushiji-rail&lang=ja` and assert the time-zone field value is `Asia/Tokyo`. Fill `Asia/Singapore`, wait for the page to settle, and assert the field still shows `Asia/Singapore`.

Keep the existing English and Hong Kong Chinese manual-planner cases filling their own time zone.

- [ ] **Step 6: Commit**

```bash
git add apps/journeys/lib/studio/planner-timezone.ts apps/journeys/lib/studio/starter-trip.ts apps/journeys/app/workroom/TripDraftHandoff.tsx apps/journeys/tests/planner-timezone.test.mjs apps/journeys/tests/starter-trip.test.mjs apps/journeys/tests/e2e/studio-trip-draft.spec.ts apps/journeys/scripts/source-manifest.json
git commit -m "Suggest the destination time zone on starter planners"
```

### Task 2: Japanese planner, saved trip and shelf

**Files:**
- Create: `apps/journeys/lib/studio/traveller-copy.ts`
- Create: `apps/journeys/tests/traveller-copy.test.mjs`
- Modify: `apps/journeys/lib/trips/guest-drafts.ts`
- Modify: `apps/journeys/lib/studio/starter-trip-save.ts`
- Modify: `apps/journeys/lib/trips/import.ts` only if the import preview would otherwise copy the new field
- Modify: `apps/journeys/app/workroom/TripDraftHandoff.tsx`
- Modify: `apps/journeys/app/travel/GuestPlanner.tsx`
- Modify: `apps/journeys/app/travel/TripIntentGuides.tsx`
- Modify: `apps/journeys/app/travel/UnsavedDraftGuard.tsx`
- Modify: `apps/journeys/app/travel/ImportPreview.tsx`
- Modify: `apps/journeys/tests/starter-trip.test.mjs`
- Modify: `apps/journeys/tests/import-contract.test.mjs`
- Modify: `apps/journeys/tests/trip-intent-guides.test.mjs`
- Modify: `apps/journeys/tests/e2e/studio-trip-draft.spec.ts`
- Modify: `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Consumes: Task 1's `StarterTripPreview`, including `locale` and `timezone`.
- Produces: `GuestTrip.presentationLocale?: 'ja'`. Produces `presentationLocaleFields(value: unknown): {presentationLocale?: 'ja'}`, which keeps only the exact value `ja`. Produces `travellerLanguage(account: 'en' | 'zh-HK', presentation?: 'ja'): 'en' | 'zh-HK' | 'ja'`.

Use these Japanese strings in the implementation and the tests:

- Planner heading `旅程を計画`, time zone `タイムゾーン`, start date `開始日（任意）`, confirmation `この旅程とメモをこの端末に保存します。`, save `この端末に旅程を保存`, saved-trips link `保存した端末の旅程を見る`
- Editor heading `この端末だけの下書き`, draft title `下書きの旅程名`, save `端末の下書きを保存`
- Shelf heading `この端末の旅程に合うガイド`, empty `この目的地に合う公開ガイドはまだありません。`, language not recorded `言語の記録なし`
- Unsaved dialog title `未保存の端末下書き`

- [ ] **Step 1: Write the failing continuity tests**

In `tests/traveller-copy.test.mjs`, assert `travellerLanguage('en', 'ja') === 'ja'` and `travellerLanguage('zh-HK') === 'zh-HK'`.

In `tests/starter-trip.test.mjs`, save a Japanese Nara starter and assert the stored draft has `presentationLocale === 'ja'`. Restore a manual trip with no presentation language and assert it is still returned. Restore a trip whose presentation language is `fr` and assert the trip is returned without `presentationLocale`.

In `tests/import-contract.test.mjs`, preview a device trip that includes `presentationLocale: 'ja'` and assert the import payload has no `presentationLocale`.

In `tests/trip-intent-guides.test.mjs`, render the shelf with `locale: 'ja'` and saved dates. Assert the guide link is `/ja/g/` plus the guide id, the shelf heading is `この端末の旅程に合うガイド`, and a normal click writes the date hint before navigation.

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `node --experimental-strip-types --test tests/traveller-copy.test.mjs tests/starter-trip.test.mjs tests/import-contract.test.mjs tests/trip-intent-guides.test.mjs`

Expected: FAIL because the Japanese presentation language and shelf behavior are not implemented.

- [ ] **Step 3: Store the presentation language and render Japanese labels**

When `reviewStarterTripSave` saves a preview whose locale is `ja`, store `presentationLocale: 'ja'` on the device draft. `restorableDeviceDrafts` keeps that value and drops any other value without dropping the trip.

Use `travellerLanguage` in the planner, the device editor, the matching shelf and the unsaved-device dialog. The first render of a Japanese starter uses the Japanese labels. Set `lang="ja"` on the planner region and the Japanese device editor.

On `/en/trips`, keep the page heading, preview controls and import confirmation in English. When the opened device trip has `presentationLocale: 'ja'`, the editor, shelf and unsaved dialog use Japanese.

Allow the existing guarded guide navigation for `ja` as well as `en` and `zh-HK`, so a Japanese shelf still writes the date hint. Leave the booking form in the account language.

- [ ] **Step 4: Run the unit tests and confirm they pass**

Run: `node --experimental-strip-types --test tests/traveller-copy.test.mjs tests/starter-trip.test.mjs tests/import-contract.test.mjs tests/trip-intent-guides.test.mjs`

Expected: PASS.

- [ ] **Step 5: Update the Nara browser checks**

In `tests/e2e/studio-trip-draft.spec.ts`, the Japanese Nara starter on `/en` and `/zh-HK` now expects `旅程を計画`, `タイムゾーン` and `この端末に旅程を保存`. After save, expect `この端末だけの下書き`. Reopen the saved trip from the trips page and expect the Japanese editor labels. Keep the English and Hong Kong Chinese manual-trip labels unchanged.

Also assert the first HTML response for the Japanese Nara planner contains `旅程を計画`.

- [ ] **Step 6: Commit**

```bash
git add apps/journeys/lib/studio/traveller-copy.ts apps/journeys/lib/trips/guest-drafts.ts apps/journeys/lib/studio/starter-trip-save.ts apps/journeys/lib/trips/import.ts apps/journeys/app/workroom/TripDraftHandoff.tsx apps/journeys/app/travel/GuestPlanner.tsx apps/journeys/app/travel/TripIntentGuides.tsx apps/journeys/app/travel/UnsavedDraftGuard.tsx apps/journeys/app/travel/ImportPreview.tsx apps/journeys/tests/traveller-copy.test.mjs apps/journeys/tests/starter-trip.test.mjs apps/journeys/tests/import-contract.test.mjs apps/journeys/tests/trip-intent-guides.test.mjs apps/journeys/tests/e2e/studio-trip-draft.spec.ts apps/journeys/scripts/source-manifest.json
git commit -m "Keep Japanese starter trips in Japanese through save and return"
```

### Task 3: Connected journey checks

**Files:**
- Modify: `apps/journeys/tests/e2e/helpers/connected-journey-browser.ts`
- Modify: `apps/journeys/tests/e2e/connected-journey.spec.ts`
- Modify: `apps/journeys/playwright.connected-journey.config.ts` only if the Japanese journeys need `timezoneId: 'Asia/Singapore'`

**Interfaces:**
- Consumes: Task 1 destination zones and Task 2 Japanese labels.
- Produces: connected checks for the Japanese Nara and Kuala Lumpur journeys, plus the unchanged English and Hong Kong Chinese journeys.

- [ ] **Step 1: Update the connected Japanese journeys**

Set the Japanese Nara and Kuala Lumpur browser journeys to `Asia/Singapore`. Assert the Nara planner shows `旅程を計画` and `Asia/Tokyo`. Assert the Kuala Lumpur planner shows `旅程を計画` and `Asia/Kuala_Lumpur`. After save, reopen from `/en/trips`, edit the Japanese trip, and assert `この端末だけの下書き` and the saved time zone. Keep the English Nara and Hong Kong Chinese West Kowloon journeys on their current labels.

Keep the closed control hiding the shelf while the saved trip stays usable. Assert no booking is sent and no v2 journey write occurs.

- [ ] **Step 2: Run the connected suite**

Prepare the verified disposable local target, then run:

`node scripts/build-connected-local.mjs`

`node node_modules/@playwright/test/cli.js test --config=playwright.connected-journey.config.ts`

Expected: the connected journey tests pass, including the Japanese return path and the destination time zones.

- [ ] **Step 3: Run the unit suite and typecheck**

Run: `npm test`

Run: `npm run typecheck`

Expected: both pass.

- [ ] **Step 4: Commit**

```bash
git add apps/journeys/tests/e2e/helpers/connected-journey-browser.ts apps/journeys/tests/e2e/connected-journey.spec.ts apps/journeys/playwright.connected-journey.config.ts
git commit -m "Check Japanese continuity and destination time zones in the connected journeys"
```
