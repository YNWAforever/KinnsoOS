# Guest trip starter implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a guest turn any currently eligible starter route into a private, editable device itinerary without creating a guide or signing in.

**Architecture:** Add optional reviewed directions to the existing starter inventory and resolve a server preview with a source digest. Public cards link to the existing Plan with Studio page. Confirmation resubmits only the key, locale and digest; the browser then stores the edited text through the existing manual device-draft function.

**Tech Stack:** Next.js 16 App Router, React 19, the existing Node test runner, and the current IndexedDB device-draft storage.

**Spec:** `docs/superpowers/specs/2026-12-18-guest-trip-starter-design.md`

## Global Constraints

- Baseline is published main `2877adfa40023cf366ec72f7328baf3499c09873`. Keep this work on `codex/guest-trip-starter-design-20261218`.
- No new public page, sitemap entry, robots rule, canonical or hreflang change.
- No new starter recipe, published guide, creator account or editorial identity.
- No account trip, automatic import, guide publication, booking action or payment.
- No MCP, catalogue, skill or hosted database change.
- No v2 event, new analytics event, raw itinerary content, prompt, search term or visitor identifier.
- Do not change Kinnso.ai, Remix, signup, the closed pilot or SEO migration.
- Do not merge or deploy. Production promotion stays on hold.
- Nara directions are exactly `近鉄奈良駅`, `大和西大寺駅` and `西ノ京駅`. The other eight recipes have no directions.
- Confirmation sends only `starter`, `lang` and `digest`. The itinerary and note never leave the browser.
- The city is preview-only. The saved record has no starter ID, Place ID list, destination ID or trip intent.
- After saving, leave the existing editor limits unchanged: 50 stops in a day, 200 total and 30 days. First confirmation uses `prepareManualTripDraft`, including its 20-stop day limit.

## Review Focus

- A confirmation request that includes typed itinerary text or a personal note must not be accepted or stored. Expected: only the three review fields are valid, and the note remains local.
- Accepting Nara unchanged must save `興福寺` and `薬師寺`, not its three stations.
- A digest mismatch or failed recheck must leave the edited form intact and write nothing.
- A recipe without a reviewed directions list must not gain directions parsed from its title.
- The existing creator URL and guide action must remain available beside Plan my trip.

---

### Task 1: Reviewed starter preview

**Files:**
- Modify: `apps/journeys/lib/editorial/starters.json`
- Modify: `apps/journeys/lib/editorial/starters.ts`
- Create: `apps/journeys/lib/studio/starter-trip.ts`
- Modify: `apps/journeys/scripts/source-manifest.json`
- Test: `apps/journeys/tests/starter-trip.test.mjs`

**Interfaces:**
- Consumes: `readStarterInventory(locale, scope, env, transport)` from `apps/journeys/lib/editorial/starters.ts`.
- Produces:

```ts
export type StarterTripPreview = {
  key: string; locale: PublicLanguage; title: string; dayTitle: string; city: string;
  stops: {title: string; url: string}[]; directions: string[];
  articleTitle: string; articleUrl: string; note: string; digest: string; href: string;
};
export type StarterTripResult =
  | {status: "ready"; preview: StarterTripPreview}
  | {status: "absent"}
  | {status: "unavailable"};
export function starterTripHref(key: string, locale: PublicLanguage): string;
export async function readStarterTrip(key: string, locale: PublicLanguage,
  env?: Environment, transport?: typeof fetch): Promise<StarterTripResult>;
```

- [ ] **Step 1: Write the failing preview tests**

Cover all nine recipes. Assert Nara returns stops `興福寺` then `薬師寺`, directions `近鉄奈良駅`, `大和西大寺駅`, `西ノ京駅`, day title `1日目`, and note `出典: {article title}\n{article url}`. Assert the other locales use `Day 1` or `第 1 天` and `Source` or `資料來源`. Assert every other recipe has empty directions. Assert the digest changes when a stop title changes and that a direction equal to a stop title, an empty direction, or a title-parsed station list returns `absent`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --experimental-strip-types --test tests/starter-trip.test.mjs`

Expected: FAIL because `readStarterTrip` is not defined.

- [ ] **Step 3: Add reviewed directions and resolve the preview**

Add `"directions": ["近鉄奈良駅", "大和西大寺駅", "西ノ京駅"]` only to `nara-kofukuji-yakushiji-rail`. A present directions list must contain 1–8 distinct non-blank strings of at most 200 characters, and none may equal a resolved stop title; otherwise omit that recipe. Absent directions means an empty list. Do not split route titles.

`starterTripHref` returns `/{publicAccountLanguage(locale)}/workroom/plan?starter={key}&lang={locale}`.

`readStarterTrip` uses the existing inventory. `unavailable` passes through. No matching recipe is `absent`. A ready preview uses the route title, reviewed stop order, city, article title and canonical URL. The digest is the SHA-256 hex of the UTF-8 JSON array `[key, locale, stopTitles, directions, articleUrl]`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --experimental-strip-types --test tests/starter-trip.test.mjs`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- apps/journeys/lib/editorial/starters.json apps/journeys/lib/editorial/starters.ts apps/journeys/lib/studio/starter-trip.ts apps/journeys/scripts/source-manifest.json apps/journeys/tests/starter-trip.test.mjs
git commit -m "Resolve reviewed starter trip previews" -- apps/journeys/lib/editorial/starters.json apps/journeys/lib/editorial/starters.ts apps/journeys/lib/studio/starter-trip.ts apps/journeys/scripts/source-manifest.json apps/journeys/tests/starter-trip.test.mjs
```

### Task 2: Public Plan my trip action

**Files:**
- Modify: `apps/journeys/app/[locale]/places/ArticleRoutes.tsx`
- Modify: `apps/journeys/tests/world-ui.test.mjs`

**Interfaces:**
- Consumes: `starterTripHref(key, locale)` from Task 1.
- Produces: a second card link with visible labels `Plan my trip`, `規劃我的行程`, `規劃我的行程` and `旅のプランを作る` for `en`, `zh-HK`, `zh-tw` and `ja`.

- [ ] **Step 1: Extend the Japanese route markup test**

In `Japanese routes respect exact Place membership and filtered first-page results`, assert that Nara contains both:

- `/en/workroom/plan?starter=nara-kofukuji-yakushiji-rail&amp;lang=ja`
- `/en/studio/guides/new?starter=nara-kofukuji-yakushiji-rail&amp;lang=ja`

Assert the plan link text is `旅のプランを作る`, the creator link remains, and the three station names are not card stop links. Assert a withdrawn Nara source still has neither starter URL.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --experimental-strip-types --test --test-name-pattern "Japanese routes respect exact Place membership" tests/world-ui.test.mjs`

Expected: FAIL because the plan URL is absent.

- [ ] **Step 3: Add the second action**

Keep the existing creator link and note. Add the localized Plan my trip link and a no-save description: `Opening this page saves nothing. You can review and edit the itinerary before saving it on this device.` Use `開啟此頁不會保存。你可以先核對及修改行程，再保存至此裝置。`, `開啟此頁不會儲存。你可以先核對及修改行程，再儲存至此裝置。` and `このページを開いても保存されません。確認して編集してから、この端末に保存できます。` for the other locales.

- [ ] **Step 4: Run the test to verify it passes**

Run the Task 2 command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- "apps/journeys/app/[locale]/places/ArticleRoutes.tsx" apps/journeys/tests/world-ui.test.mjs
git commit -m "Add guest trip actions to starter cards" -- "apps/journeys/app/[locale]/places/ArticleRoutes.tsx" apps/journeys/tests/world-ui.test.mjs
```

### Task 3: Source recheck without itinerary content

**Files:**
- Create: `apps/journeys/app/api/starter-trip/route.ts`
- Modify: `apps/journeys/scripts/source-manifest.json`
- Test: `apps/journeys/tests/starter-trip.test.mjs`

**Interfaces:**
- Consumes: `readStarterTrip(key, locale, env, transport)`.
- Produces: `POST /api/starter-trip`, returning `{ok: true}` or `{ok: false, code: "invalid" | "route_needs_review" | "unavailable"}`.

- [ ] **Step 1: Write the failing route tests**

Assert a body whose only fields are matching `starter`, `lang` and `digest` returns 200. Assert an added `note`, duplicated field, missing digest, mismatched digest or absent recipe returns the specified failure and does not call a storage function. Assert inventory `unavailable` returns 503. Assert the response uses `cache-control: no-store` and `x-robots-tag: noindex, nofollow` and sets no cookie.

- [ ] **Step 2: Run the new test names**

Run: `node --experimental-strip-types --test --test-name-pattern "starter trip recheck" tests/starter-trip.test.mjs`

Expected: FAIL because the route does not exist.

- [ ] **Step 3: Implement the route**

Accept only a JSON object with exactly those three string fields. Compare `digest` with a fresh `readStarterTrip` result. Return 400 `invalid`, 409 `route_needs_review`, 503 `unavailable` or 200 `{ok: true}`. Do not write a draft, log the body, or set a cookie.

- [ ] **Step 4: Run the test to verify it passes**

Run the Task 3 command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- apps/journeys/app/api/starter-trip/route.ts apps/journeys/scripts/source-manifest.json apps/journeys/tests/starter-trip.test.mjs
git commit -m "Recheck starter sources without receiving itineraries" -- apps/journeys/app/api/starter-trip/route.ts apps/journeys/scripts/source-manifest.json apps/journeys/tests/starter-trip.test.mjs
```

### Task 4: Confirm and save locally

**Files:**
- Create: `apps/journeys/lib/studio/starter-trip-save.ts`
- Modify: `apps/journeys/app/workroom/TripDraftHandoff.tsx`
- Modify: `apps/journeys/app/workroom/TaskStarter.tsx`
- Modify: `apps/journeys/app/workroom/ConversationHome.tsx`
- Modify: `apps/journeys/app/travel/Workbench.tsx`
- Modify: `apps/journeys/app/[locale]/[[...route]]/page.tsx`
- Modify: `apps/journeys/scripts/source-manifest.json`
- Test: `apps/journeys/tests/starter-trip.test.mjs`

**Interfaces:**
- Consumes: `StarterTripPreview`, `POST /api/starter-trip`, and `prepareManualTripDraft(input, identity)`.
- Produces:

```ts
export async function reviewStarterTripSave(preview: StarterTripPreview, input: {
  title: string; dayTitle: string; stops: string[]; note: string;
  timezone: string; startDate: string; identity: DeviceTripIdentity;
}, transport?: typeof fetch): Promise<{ok: true; draft: GuestTrip} | {ok: false; code: "route_needs_review" | "unavailable" | "invalid"}>;
```

- [ ] **Step 1: Write the failing save tests**

Assert a 200 response produces a manual draft whose unchanged Nara stops are the two temples, whose first-stop note starts with the source credit, and whose `destinationId` and `tripIntent` are absent. Assert the posted JSON contains only the key, locale and digest. Assert 409 and 503 return failure without calling `prepareManualTripDraft`. Assert a note over 4,000 characters returns `invalid` after a successful recheck and does not produce a draft.

- [ ] **Step 2: Run the save test**

Run: `node --experimental-strip-types --test --test-name-pattern "starter trip local save" tests/starter-trip.test.mjs`

Expected: FAIL because the save function is not defined.

- [ ] **Step 3: Wire the existing planner**

On `workroom/plan`, when the query contains only `starter` and `lang`, resolve it on the server and pass a ready preview to the existing planner. Render the trip handoff immediately. Show directions separately from editable stops. On confirmation, call `reviewStarterTripSave`; only `ok: true` continues through the existing `saveGuestTrip` and read-back flow. For `route_needs_review` or `unavailable`, keep the current field values and show `This route needs review. Your edits are still here, and nothing was saved.` or `The route could not be checked. Your edits are still here, and nothing was saved.` The Hong Kong Chinese text is 此路線需要再核對。你的修改仍在此頁，尚未保存。 and 暫時未能核對路線。你的修改仍在此頁，尚未保存。 Any query parameter besides starter and lang leaves the existing planner unchanged. An absent or unavailable preview explains that the route is unavailable and shows the existing empty manual plan. Do not change the 50-stop editor limit.

- [ ] **Step 4: Run the save and handoff tests**

Run the Task 4 command and `node --experimental-strip-types --test tests/guest-planner.test.mjs`.

Expected: PASS, with the existing 50-stop editor copy unchanged.

- [ ] **Step 5: Commit**

```bash
git add -- apps/journeys/lib/studio/starter-trip-save.ts apps/journeys/app/workroom/TripDraftHandoff.tsx apps/journeys/app/workroom/TaskStarter.tsx apps/journeys/app/workroom/ConversationHome.tsx apps/journeys/app/travel/Workbench.tsx "apps/journeys/app/[locale]/[[...route]]/page.tsx" apps/journeys/scripts/source-manifest.json apps/journeys/tests/starter-trip.test.mjs
git commit -m "Save a reviewed starter only after confirmation" -- apps/journeys/lib/studio/starter-trip-save.ts apps/journeys/app/workroom/TripDraftHandoff.tsx apps/journeys/app/workroom/TaskStarter.tsx apps/journeys/app/workroom/ConversationHome.tsx apps/journeys/app/travel/Workbench.tsx "apps/journeys/app/[locale]/[[...route]]/page.tsx" apps/journeys/scripts/source-manifest.json apps/journeys/tests/starter-trip.test.mjs
```

### Task 5: Boundary verification

**Files:**
- Modify: `apps/journeys/tests/starter-trip.test.mjs`

**Interfaces:**
- Consumes: the finished preview, card, route and save behavior.
- Produces: no new runtime interface.

- [ ] **Step 1: Add the boundary assertions**

Assert all nine previews resolve, no saved draft contains a direction unless that direction was explicitly included in `stops`, reload restoration accepts the manual record without a starter field, and the creator URL remains present for every recipe.

- [ ] **Step 2: Run the focused suite**

Run: `node --experimental-strip-types --test tests/starter-trip.test.mjs tests/guest-planner.test.mjs` and `node --experimental-strip-types --test --test-name-pattern "Japanese routes respect exact Place membership" tests/world-ui.test.mjs`.

Expected: PASS.

- [ ] **Step 3: Check the branch boundary**

Run: `git diff --check 2877adfa40023cf366ec72f7328baf3499c09873..HEAD`

Expected: no whitespace errors, no sitemap or robots changes, and no MCP, catalogue, skill or SQL files.

- [ ] **Step 4: Commit**

```bash
git add -- apps/journeys/tests/starter-trip.test.mjs
git commit -m "Cover guest starter trip boundaries" -- apps/journeys/tests/starter-trip.test.mjs
```
