# Trip Booking Date Handoff Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a traveller who opens a matched guide from a dated saved device trip choose to fill the existing request-only booking form with that trip's date range, without automatic submission or new tracking.

**Architecture:** A browser-only `sessionStorage` helper derives a short-lived guide-bound date hint from the last confirmed device-trip save. The guide shelf writes it only when guarded same-tab navigation commits. The authenticated `BookingForm` reads it, offers an explicit localized action, applies only the two date fields after revalidating it, and leaves all existing booking behavior and server contracts unchanged.

**Tech Stack:** Next.js 16 App Router, React 19 client components, browser `sessionStorage`, TypeScript, Node test runner and Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-trip-booking-handoff-design.md`

## Global Constraints

- Baseline is local integration `bd1be3784` on branch `codex/trip-booking-handoff-design-20261218`. Keep implementation on a separate review branch without pushing, merging or deploying until separate approval.
- The hint contains only `version`, `guideId`, `startsOn`, optional `endsOn` and `expiresAt`. Never include trip ID, owner ID, title, city, stops, notes, time zone, destination or account ID.
- Only manual saved device trips with a usable start date produce a hint. Use the last confirmed save, never unsaved editor values.
- Only the exact guide and same browser tab receive the hint. Lifetime is the earlier of thirty minutes after the shelf click and tab close. Normal new-tab, middle-click and modifier opens write no hint.
- Never auto-fill, auto-submit, reserve dates, pay, create an account trip or contact a creator. Applying the hint changes only the start and end fields and keeps party size and message.
- Existing booking recovery, pending commands, duplicate protection, unavailable-date behavior and withdrawal remain authoritative.
- Do not change booking API bodies, server validation, database functions, emails or notifications.
- Do not change journey-flow storage, tracking fragments or v2 events for the hint. Starter shelf measurement remains off; existing legacy measurement behavior is unchanged.
- Localize the action for `en`, `zh-HK`, `zh-tw`, `zh-cn`, `ja`, `ko` and `th`.
- Do not change signup, the closed traveller pilot, production settings, Kinnso.ai, Remix, sitemap, robots, canonical, hreflang, SEO migration, payments or paid scans.

## Review Focus

- An unsaved start-date or day-count edit could leak into a later direct booking. Expected: a hint uses only the last confirmed device save. Save and leave uses the newly confirmed save; discard uses the previous confirmed save; cancelling writes nothing.
- A stale hint could survive a shelf click from an undated trip. Expected: every committed device shelf link click replaces or clears the previous hint record.
- Expired, malformed or other-guide records could break booking recovery. Expected: invalid records are safely removed, valid other-guide records are ignored and preserved, and storage failure never blocks navigation or the form.
- Applying dates could overwrite party size, a message or a pending request. Expected: party size and message are preserved, pending/busy forms never show the action, and nothing is sent until explicit submission.
- A hint could leak into URL, server payload or v2 measurement. Expected: only the two visible date fields reach the existing booking request body, and no journey-flow key or event is written.

---

### Task 1: Browser-only date hint helper

**Files:**
- Create: `apps/journeys/lib/trips/booking-date-hint.ts`
- Create: `apps/journeys/tests/booking-date-hint.test.mjs`
- Modify: `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Consumes: `GuestTrip` shape from `apps/journeys/lib/trips/guest-drafts.ts` and `uuid` from `apps/journeys/lib/api/validation.ts`.
- Produces:

```ts
export type BookingDateRange = { startsOn: string; endsOn: string | null };
export const BOOKING_DATE_HINT_KEY = 'kinnso-booking-date-hint-v1';
export const BOOKING_DATE_HINT_TTL_MS = 30 * 60 * 1000;
export function savedTripDateRange(
  trip: Pick<GuestTrip, 'origin' | 'startDate' | 'days'>,
  now?: number,
): BookingDateRange | null;
export function writeBookingDateHint(guideId: string, dates: BookingDateRange, now?: number, storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): void;
export function readBookingDateHint(guideId: string, now?: number, storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): BookingDateRange | null;
export function clearBookingDateHint(guideId?: string, storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): void;
```

- [ ] **Step 1: Write failing helper tests in `tests/booking-date-hint.test.mjs`**

Use `now = Date.UTC(2026, 11, 18, 9, 0, 0)` and a manual trip starting `2026-12-20` with three days. Assert:

- `savedTripDateRange` returns `{startsOn:'2026-12-20', endsOn:'2026-12-22'}`. One day returns `endsOn:null`. Month and year rollover are inclusive calendar math.
- It returns `null` for non-manual drafts, `startDate:null` or empty, invalid dates such as `2026-02-30`, a past date, zero days or more than 30 days.
- Writing stores exactly `{version:1, guideId, startsOn, endsOn, expiresAt:now+1800000}` under `BOOKING_DATE_HINT_KEY` in the supplied storage fake. `endsOn` may be `null`.
- Reading the same guide before expiry returns only `{startsOn, endsOn}`. At `expiresAt` exactly it returns `null` and removes the record.
- A valid record for a different guide returns `null` and remains available to its original guide until applied, a successful request, clearing or expiry. Invalid JSON, wrong version, extra or missing members, invalid or past dates, end before start, end more than 29 days after start and expired or overlong records return `null` and are removed even on a different-guide read. Verify the UTC midnight and maximum remaining lifetime boundaries.
- A newer write replaces the single record. `clearBookingDateHint()` removes any record. `clearBookingDateHint(otherGuideId)` leaves a record for this guide, while matching or invalid records are removed.
- A storage fake whose `getItem`, `setItem` or `removeItem` throws never makes write/read/clear throw. No-storage environments return `null`/do nothing.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --experimental-strip-types --test tests/booking-date-hint.test.mjs`

Expected: FAIL because `lib/trips/booking-date-hint.ts` does not exist.

- [ ] **Step 3: Implement the helper and register the new files**

Use a UTC date-only validator and arithmetic. Accept a date only when `/^\\d{4}-\\d{2}-\\d{2}$/` matches, it is not year zero, and `new Date(value+'T00:00:00.000Z').toISOString().slice(0,10) === value`. `endsOn` is `null` for one day and otherwise `date(start + days.length - 1 days)`. `savedTripDateRange` accepts only `origin==='manual'`, a valid `startDate` on or after UTC today from `now`, and 1–30 days.

Default storage lookup must check for browser `window` and wrap `window.sessionStorage` access. All read/write/remove operations catch storage exceptions. Validate record keys exactly and require UUID `guideId`, exact range constraints and finite integer `expiresAt`. On every read, require a start date on or after UTC today and `now < expiresAt <= now + BOOKING_DATE_HINT_TTL_MS`. Remove invalid records best-effort before checking the guide match. Ignore a valid mismatched record and preserve it for the original guide. `clearBookingDateHint` with no ID removes unconditionally; with an ID removes only a matching or structurally invalid record. Do not access browser storage at module import time.

Add `lib/trips/booking-date-hint.ts` and `tests/booking-date-hint.test.mjs` to `apps/journeys/scripts/source-manifest.json` beside existing trip/test entries.

- [ ] **Step 4: Run the test to verify it passes**

Run the Task 1 command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- apps/journeys/lib/trips/booking-date-hint.ts apps/journeys/tests/booking-date-hint.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "Add short-lived booking date hint helper" -- apps/journeys/lib/trips/booking-date-hint.ts apps/journeys/tests/booking-date-hint.test.mjs apps/journeys/scripts/source-manifest.json
```

### Task 2: Write a hint only when guarded device-shelf navigation commits

**Files:**
- Modify: `apps/journeys/app/travel/TripIntentGuides.tsx`
- Modify: `apps/journeys/app/travel/GuestPlanner.tsx`
- Modify: `apps/journeys/tests/trip-intent-guides.test.mjs`
- Modify: `apps/journeys/tests/guest-planner.test.mjs`

**Interfaces:**
- Consumes: Task 1 `savedTripDateRange`, `writeBookingDateHint`, `clearBookingDateHint`, and `BookingDateRange`.
- Produces: optional `TripIntentGuides` prop `savedTripDates?: () => BookingDateRange | null`. `GuestPlanner` passes a getter that reads its last confirmed saved manual snapshot.

- [ ] **Step 1: Write the failing navigation tests**

In `guest-planner.test.mjs`, initialize a manual saved draft with a valid future `startDate` and multiple days and `tripGuideMatchingEnabled` true. Read the `TripIntentGuides` stub element's props and assert `savedTripDates()` returns the saved range. Change the visible start date or add a day without saving and assert the getter still returns the prior confirmed range. Complete a successful save and assert the getter returns the new range. Restore/resume a different saved copy and assert it updates. Delete the current copy and assert the getter returns `null`. A non-manual guide copy returns `null`.

In `trip-intent-guides.test.mjs`, mount a device shelf with a guide card and a getter returning a date range. Use a draft-navigation harness that captures the `prepareDestination` callback and invokes it only when simulating committed navigation. Assert nothing is written while the card renders or before the navigation callback runs. Invoking the callback writes one hint for the clicked guide's exact UUID and returns the expected destination (plus any existing tracking fragment). With an account shelf (`deviceOnly:false`) the callback writes nothing even if a getter is supplied. A committed device click whose getter returns `null` clears any previous hint record.

Also exercise an unsaved-edit guard path that defers the callback: cancel/continue editing does not call it or write; Save and leave runs it after the getter updates to the saved range; discard runs it against the previous confirmed range.

Keep the existing locale condition around guarded guide navigation. For the current `en` and `zh-HK` shelf path the callback writes the hint. A shelf rendered with another locale keeps its current plain-link behavior and writes no hint. Do not expand shelf navigation to more locales in this plan.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --experimental-strip-types --test tests/guest-planner.test.mjs tests/trip-intent-guides.test.mjs`

Expected: FAIL because `GuestPlanner` does not supply the getter and `TripIntentGuides` never writes a hint.

- [ ] **Step 3: Track the confirmed snapshot and write on committed navigation**

In `GuestPlanner.tsx`, add a ref holding the last confirmed plain saved manual copy. Initialize it from `initialDraft` when present, update it after `save()` confirms device storage read-back, when resuming a saved copy, and clear it when deleting the current copy. Do not update it during edit handlers, failed save, or account invalidation. Pass `savedTripDates={() => savedTripDateRange(confirmed.current)}` to `TripIntentGuides` with the existing device shelf props. Keep legacy `tripIntent` and new `guideContext` shelf context and `measurementEnabled` behavior unchanged.

In `TripIntentGuides.tsx`, add optional `savedTripDates` to `Props` and thread it to `GuideShelf`. Inside the existing same-tab guide link click callback passed to `requestNavigation`, after the guard has committed navigation and only when `deviceOnly` and the existing supported-locale condition permits guarded navigation:

```ts
const dates = savedTripDates?.();
if (dates) writeBookingDateHint(guide.id, dates);
else clearBookingDateHint();
```

Only call the helper when the prop is supplied so account shelves and callers without it remain unchanged. Storage helpers must never alter the returned destination or prevent `router.push`. Leave `recordMatchedGuideOpened` and `measurementEnabled` logic unchanged for both starter and legacy contexts.

- [ ] **Step 4: Run the focused tests to verify they pass**

Run the Task 2 command. Expected: PASS, including existing starter and legacy shelf behavior and account-shelf isolation.

- [ ] **Step 5: Commit**

```bash
git add -- apps/journeys/app/travel/TripIntentGuides.tsx apps/journeys/app/travel/GuestPlanner.tsx apps/journeys/tests/trip-intent-guides.test.mjs apps/journeys/tests/guest-planner.test.mjs
git commit -m "Handoff saved trip dates when opening a matched guide" -- apps/journeys/app/travel/TripIntentGuides.tsx apps/journeys/app/travel/GuestPlanner.tsx apps/journeys/tests/trip-intent-guides.test.mjs apps/journeys/tests/guest-planner.test.mjs
```

### Task 3: Offer and apply the hint inside the booking form

**Files:**
- Modify: `apps/journeys/app/travel/BookingRequestPanel.tsx`
- Modify: `apps/journeys/lib/seo/booking-labels.ts`
- Modify: `apps/journeys/tests/booking-panel-policy.test.mjs`

**Interfaces:**
- Consumes: Task 1 `readBookingDateHint` and `clearBookingDateHint`.
- Produces: localized `BookingLabels` properties `useSavedTripDates`, `savedTripDatesNote` and `savedTripDatesApplied`; an explicit non-submit action in `BookingForm` that fills `startsOn` and `endsOn` only.

- [ ] **Step 1: Write failing form and label tests**

In `booking-panel-policy.test.mjs`, map the new `../../lib/trips/booking-date-hint` dependency to a controlled fixture module and keep the real booking form harness. Add tests that:

- No action renders for a signed-out panel because no `BookingForm` exists. With an authenticated form and `recovery.ready:false` no action renders.
- With recovery ready, no pending command and a valid hint for the exact guide, the localized action and note render. `measurementEnabled` remains whatever the existing prop supplies.
- Selecting the action re-reads the hint, sets start and end values from it, preserves existing party size and message, sets the recovery draft dirty/edited state, calls `clearBookingDateHint(guideId)`, removes the action and sets the localized applied status. It makes zero `fetch` calls.
- If the second read returns `null` (expired/replaced after first render), selecting does nothing except hide the action.
- A pending request or busy form hides/blocks the action. A recovered draft is not changed until the traveller explicitly selects the action. With a recovered draft, selecting changes dates only.
- A one-day hint sets `endsOn:''`; multi-day sets the inclusive ISO end.
- On successful `201` booking submission, any remaining hint for the guide is cleared before the reset form renders. Existing 401 expiry, unavailable-date, duplicate, uncertain/pending and withdraw tests remain unchanged.

Add label coverage assertions that `bookingLabels` for all seven languages defines nonblank strings for the three new keys. The English values are `Use dates from my saved trip`, `These dates came only from your saved device trip in this tab. Nothing is sent until you choose Send request.` and `Saved trip dates added. Review them before sending your request.`

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --experimental-strip-types --test tests/booking-panel-policy.test.mjs`

Expected: FAIL because the label keys and form action do not exist.

- [ ] **Step 3: Implement the explicit action and localized copy**

In `booking-labels.ts`, add the three string properties to the English object and every locale (`en`, `zh-HK`, `zh-tw`, `zh-cn`, `ja`, `ko`, `th`). Use the design's English copy and equivalent translations that preserve "saved device trip", "this tab", and "nothing is sent until Send request". Suggested copy:

- `zh-HK`: `使用已儲存行程的日期`, `這些日期僅來自此分頁中你已儲存的裝置行程。在你選擇「送出申請」前，不會傳送任何資料。`, `已加入已儲存行程的日期。送出申請前請先核對。`
- `zh-tw`: `使用已儲存行程的日期`, `這些日期僅來自此分頁中你已儲存的裝置行程。在你選擇「送出申請」前，不會傳送任何資料。`, `已加入已儲存行程的日期。送出申請前請先核對。`
- `zh-cn`: `使用已保存行程的日期`, `这些日期仅来自此标签页中你已保存的设备行程。在你选择“提交申请”前，不会发送任何内容。`, `已添加已保存行程的日期。提交申请前请先核对。`
- `ja`: `保存した旅行の日程を使う`, `この日程は、このタブに保存されている端末内の旅行プランからのみ引き継がれました。「リクエストを送信」を選ぶまで何も送信されません。`, `保存した旅行の日程を入力しました。送信する前に確認してください。`
- `ko`: `저장한 여행 날짜 사용`, `이 날짜는 이 탭에 저장된 기기 여행에서만 가져왔습니다. 요청 보내기를 선택하기 전에는 아무것도 전송되지 않습니다.`, `저장한 여행 날짜를 입력했습니다. 보내기 전에 확인하세요.`
- `th`: `ใช้วันที่จากทริปที่บันทึกไว้`, `วันที่เหล่านี้นำมาจากทริปที่บันทึกไว้ในอุปกรณ์นี้ในแท็บนี้เท่านั้น จะไม่มีการส่งข้อมูลจนกว่าคุณจะเลือกส่งคำขอ`, `เพิ่มวันที่จากทริปที่บันทึกไว้แล้ว โปรดตรวจสอบก่อนส่งคำขอ`

In `BookingRequestPanel.tsx`, import `readBookingDateHint`/`clearBookingDateHint` only in the client component. In `BookingForm`, hold an optional valid `BookingDateRange` in state. After `recovery.ready` becomes true, an effect reads the hint for `guideId`; read only when there is no pending command. Do not read for anonymous visitors because `BookingForm` is already gated on `actorId`. Hide or clear the action when busy.

Render a `type="button"` action and localized note above the booking fields only when a hint exists, recovery is ready, no pending command exists and the form is not busy. The action handler must re-read `readBookingDateHint(guideId)` at click time. If no valid hint remains, set the hint state to null and return without changing the form. Otherwise update only `startsOn` and, for a multi-day hint, `endsOn` (empty string when `endsOn` is null), preserving party size and message. Set `edited` true so existing workspace recovery persists the revised draft, clear the hint for this guide, remove the action, clear obsolete overlap and invalid-request warnings while retaining unrelated errors, and set the localized applied status. Do not call `fetch`, `submit`, `retain` or the booking API from this handler.

After the existing successful 201 acknowledgement clears the form, also clear any remaining hint for `guideId` and set hint state null before/with the reset. Preserve all existing error/retry/pending logic and payload construction. Do not pass hint data into request headers or bodies.

- [ ] **Step 4: Run the focused tests to verify they pass**

Run: `node --experimental-strip-types --test tests/booking-panel-policy.test.mjs tests/booking-date-hint.test.mjs tests/booking-routes.test.mjs tests/booking-request-api.test.mjs`

Expected: PASS, including unchanged request payload, recovery, expiry, unavailable-date, duplicate and withdrawal behavior.

- [ ] **Step 5: Commit**

```bash
git add -- apps/journeys/app/travel/BookingRequestPanel.tsx apps/journeys/lib/seo/booking-labels.ts apps/journeys/tests/booking-panel-policy.test.mjs
git commit -m "Offer saved device trip dates in booking request form" -- apps/journeys/app/travel/BookingRequestPanel.tsx apps/journeys/lib/seo/booking-labels.ts apps/journeys/tests/booking-panel-policy.test.mjs
```

### Task 4: Browser verification and final boundary checks

**Files:**
- Modify: `apps/journeys/tests/e2e/studio-trip-draft.spec.ts`

**Interfaces:**
- Consumes: the complete Task 2 and Task 3 flow.
- Produces: local browser evidence that a saved dated device trip can offer and apply dates on its matched guide booking form without an automatic request or journey-flow write.

- [ ] **Step 1: Add a local browser scenario for the complete handoff**

Extend the existing Nara starter shelf browser test or add a focused test using the same fixture routes. Use a future `startDate` and at least two trip days. Save the device trip, verify the stored `guideContext` and dates, then follow the shelf guide link in the same tab. Intercept the guide page's `/api/booking-requests` GET locally with `{ok:true,data:{actorId:<uuid>,items:[]}}` so the authenticated form renders without real sign-in, and expose an unavailable-dates GET response. Before saving, assert no date-hint session record exists. After the shelf click, assert the record contains only the expected guide ID, dates and expiry.

Have the first authenticated-state response return 401 so the guide renders the signed-out prompt. Assert **Use dates from my saved trip** is absent while the hint still exists in tab storage. Then switch the local fixture to the authenticated response and reload the same guide to simulate returning after sign-in; the still-valid hint remains available. Assert **Use dates from my saved trip** appears, clicking it fills the start and inclusive end inputs, and zero POST requests were sent. Confirm the hint is removed. Then submit explicitly with the existing button and a local mocked 201 receipt; inspect the POST body contains only the existing fields with the dates, party size and message. Assert no `/api/journey-flow` POST occurs for the starter path and no date metadata appears in the payload.

Also cover a reload before applying: the still-valid hint remains available. A stale/expired record, a record for another guide and an ordinary new-tab open show the normal booking form without the action or saved dates. Verify that a valid record for another guide persists and the action reappears when the same tab navigates to and reloads its original guide. The exact expired/malformed cases can reuse direct `sessionStorage` fixtures.

- [ ] **Step 2: Run the focused browser test**

Run: `npm exec playwright test -- --config=playwright.home.config.ts --grep "saved trip dates|booking date hint|Nara starter"`

Expected: the new scenario passes in Chromium. If the pinned Chromium runtime is unavailable, report that limitation without changing the test.

- [ ] **Step 3: Run the affected suites, full suite and build**

Run: `node --experimental-strip-types --test tests/booking-date-hint.test.mjs tests/guest-planner.test.mjs tests/trip-intent-guides.test.mjs tests/booking-panel-policy.test.mjs tests/booking-routes.test.mjs tests/booking-request-api.test.mjs tests/guest-draft-recovery.test.mjs tests/trip-workflow-recovery.test.mjs`

Run: `npm exec playwright test -- --config=playwright.home.config.ts`

Run: `npm test`, `npm run typecheck` and `npm run build`.

Expected: all pass; existing warnings and documented skips may remain.

- [ ] **Step 4: Check the branch boundary**

Confirm `git diff --check` has no errors and only planned helper, planner/shelf, label, booking-form, manifest and test files changed. Confirm there are no changes to booking API payload/schema, SQL migrations, journey-flow storage keys, production configuration, sitemap, robots, canonical or hreflang behavior. Verify the starter path produces no journey-flow writes and the date hint is absent from requests and server fields.

- [ ] **Step 5: Commit**

```bash
git add -- apps/journeys/tests/e2e/studio-trip-draft.spec.ts
git commit -m "Verify saved trip dates reach the matching guide booking form" -- apps/journeys/tests/e2e/studio-trip-draft.spec.ts
```
