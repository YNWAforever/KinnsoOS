# Traveller-First Discovery and Mobile Planner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make private trip planning the primary starter action, make the reviewed-route planner clear on a phone, and let a traveller reveal and directly continue saved device trips.

**Architecture:** Keep the existing public pages, account routes, IndexedDB store and `GuestTrip` record. Reorder the existing starter card links, reorganise the ready-starter branch around the existing `StarterTripPreview`, and consolidate the `/trips` device sequence into the existing `ImportPreview` component. Preserve its mounted editor state as `/trips` changes between signed-out and signed-in content. Matching guides, booking-date hints and account import continue through their existing code paths.

**Tech Stack:** Journeys, Next.js, React, TypeScript, CSS Modules, Node test runner, esbuild component harnesses, Playwright, local Supabase.

**Spec:** `docs/superpowers/specs/2026-12-19-traveller-first-discovery-and-mobile-design.md`

## Global Constraints

- Work only in the isolated `codex/traveller-first-discovery-design-20261219` worktree. Implementation, publication, merge and production release need their own user authorization.
- Keep production promotion on hold. Signup stays disabled, the production traveller pilot stays closed and v2 tracking stays off. Both old sites stay live and the SEO migration stays on hold.
- Booking remains request-only. Payments, paid scans and automatic publishing stay off.
- Add no route, API, database migration, stored field or IndexedDB schema change. Keep the exact 415-path sitemap, robots, canonical, hreflang and structured-data boundaries.
- Keep the existing account-language boundary. Public card labels cover English, Japanese, Hong Kong Chinese and Taiwan Chinese. Japanese traveller controls remain bounded to the planner, editor, shelf and unsaved dialog. `/trips` controls stay in the account language.
- Opening a starter writes nothing. Listing saved device copies stays behind an explicit click. Source credits, validation, withdrawal handling, unsaved-navigation protection, account changes, delete confirmation and duplicate-save recovery keep their current outcomes.
- Do not add measurement events or new network calls for presentation. Existing feature and consent gates stay authoritative.
- Work from `apps/journeys` for application commands. Update `scripts/source-manifest.json` only if a task adds a source or test file. Keep credentials and private evidence out of Git.

## Review Focus

1. A public starter card must keep the creator path reachable while the traveller action becomes the first filled, first tabbed action and retains its original source and stop links. Task 1 pins the DOM order, destinations and accessible descriptions in all four card locales.
2. Closing or reopening the optional route-adjustment disclosure must not drop edited day or stop names when the traveller saves. Task 2 pins the closed initial state, edited values and saved draft contents.
3. A browser user must not see saved-device titles before choosing `Show saved trips`, and a failed reread must clear any older import preview. Task 3 pins the read boundary, preview reset and corrupt-copy handling.
4. Signing in, signing out or invalidating an account while a device editor is open must keep the in-tab edits and local identity available for explicit recovery. Task 3 pins the keyed `/trips` placement and mounted-editor behaviour.
5. At 360-pixel and 390-pixel widths, long source titles, directions and save actions must stay in the viewport above the fixed mobile navigation, and a confirmed save must move focus to the editor heading. Task 2 and Task 4 pin layout, non-overlap and focus.

---

### Task 1: Traveller-first public starter cards

**Files:**
- Modify: `apps/journeys/app/[locale]/places/ArticleRoutes.tsx`
- Modify: `apps/journeys/app/[locale]/places/places.module.css`
- Modify: `apps/journeys/tests/native-article-reader.test.mjs`
- Modify: `apps/journeys/tests/world-ui.test.mjs`

**Interfaces:**
- Consumes: existing `publicStarters(locale, articles, placeId)` results, `starterTripHref(plan.key, locale)` and creator `plan.href`.
- Produces: card action attributes `data-starter-action="plan"` and `data-starter-action="creator"`. The plan link uses the existing localized traveller wording, appears before the creator link in DOM and visual order, and references `route-trip-note`. The creator link keeps its Studio destination and references `route-creator-note`, which follows the card group.

- [ ] **Step 1: Write failing card-order and accessibility tests**

In `tests/native-article-reader.test.mjs`, extend the nine-recipe test. For every locale, extract the two links carrying `data-starter-action` and assert that:

```js
const planIndex = routeSection.indexOf('data-starter-action="plan"');
const creatorIndex = routeSection.indexOf('data-starter-action="creator"');
assert.ok(planIndex >= 0 && creatorIndex > planIndex);
assert.ok(planIndex > routeSection.indexOf('href="' + row.url + '"'));
assert.ok(planIndex > routeSection.lastIndexOf('<li><a href='));
const planTag = routeSection.match(/<a[^>]*data-starter-action="plan"[^>]*>/)[0];
const creatorTag = routeSection.match(/<a[^>]*data-starter-action="creator"[^>]*>/)[0];
assert.match(planTag, /aria-describedby="route-trip-note"/);
assert.match(creatorTag, /aria-describedby="route-creator-note"/);
```

Keep the original article URL and ordered stop URL assertions. Assert the primary name is the existing localized trip label plus ` · ` and the route:

```js
const expectedTripLabel = {
  en: 'Plan my trip', 'zh-HK': '規劃我的行程', 'zh-tw': '規劃我的行程', ja: '旅のプランを作る',
}[locale];
assert.ok(routeSection.includes(`aria-label="${expectedTripLabel} · ${recipe.route}"`));
```

In `tests/world-ui.test.mjs`, extend the existing readings assertions for `en`, `zh-HK`, `zh-tw` and filtered Japanese. For each rendered starter card, assert its last two action links are the plan link followed by the creator link, their label text matches the existing locale wording and both hrefs match the existing `starterTripHref` and Studio destinations. Assert `route-trip-note` precedes the card group and `route-creator-note` follows it.

- [ ] **Step 2: Run the focused tests and confirm the order assertions fail**

Run from `apps/journeys`:

`node --experimental-strip-types --test tests/native-article-reader.test.mjs tests/world-ui.test.mjs`

Expected: FAIL because the creator action is still first and the note/action attributes do not exist.

- [ ] **Step 3: Reverse the action hierarchy in `ArticleRoutes.tsx` and style it**

Replace the positional label tuple with a per-locale object containing `heading`, `tripAction`, `tripNote`, `creatorAction` and `creatorNote`. Keep the existing localized wording. Render in this order:

1. Section heading and one traveller note with `id="route-trip-note"`.
2. The card grid. Each card keeps its route heading, source article link and ordered stop links.
3. The filled `Plan my trip` link with `data-starter-action="plan"`, `href={starterTripHref(plan.key, locale)}`, `aria-describedby="route-trip-note"` and its route-specific accessible label.
4. A quieter creator link with `data-starter-action="creator"`, `href={plan.href}`, `aria-describedby="route-creator-note"` and its route-specific accessible label.
5. One muted `route-creator-note` paragraph after the card grid.

Keep the original article attribution link and stop links unchanged. Do not add a raw URL label or a form/button to the card.

In `places.module.css`, keep `.plan .primary` as the full-width orange card action and add a `.creatorAction` style for the secondary link. Use an underline, a 44-pixel minimum target and visible focus. Add `.creatorNote` as muted supporting copy. Ensure both actions wrap without horizontal overflow at narrow widths and that the primary remains the only filled action.

- [ ] **Step 4: Run the focused tests and confirm they pass**

Run:

`node --experimental-strip-types --test tests/native-article-reader.test.mjs tests/world-ui.test.mjs`

Expected: PASS.

- [ ] **Step 5: Run type checking and commit**

Run: `npm run typecheck`

Expected: PASS.

```bash
git add apps/journeys/app/[locale]/places/ArticleRoutes.tsx apps/journeys/app/[locale]/places/places.module.css apps/journeys/tests/native-article-reader.test.mjs apps/journeys/tests/world-ui.test.mjs
git commit -m "Put traveller planning first on starter cards"
```

---

### Task 2: Reviewed-route mobile planner and saved editor focus

**Files:**
- Modify: `apps/journeys/app/workroom/TripDraftHandoff.tsx`
- Modify: `apps/journeys/app/travel/GuestPlanner.tsx`
- Modify: `apps/journeys/app/workroom/workroom.css`
- Modify: `apps/journeys/lib/studio/traveller-copy.ts`
- Modify: `apps/journeys/tests/traveller-copy.test.mjs`
- Modify: `apps/journeys/tests/e2e/studio-trip-draft.spec.ts`
- Modify: `apps/journeys/tests/e2e/helpers/connected-journey-browser.ts`

**Interfaces:**
- Consumes: `StarterTripPreview.articleTitle`, `StarterTripPreview.articleUrl`, `title`, `city`, `stops`, `directions` and `note`.
- Produces: optional `GuestPlanner` prop `focusHeading?: boolean`. When true, its first mount focuses the existing device-editor heading. `TripDraftHandoff` and the Task 3 direct-edit action pass this prop. Moving the existing `Save device draft` path into this editor does not change its storage, retry or parent callback behaviour.
- Adds these `travellerCopy` entries:

```ts
"Saved device trips": "保存した端末の旅程",
"Source": "出典",
"Opens in a new tab": "新しいタブで開く",
"Adjust route and stop names (optional)": "ルートの日名と立ち寄り先を調整（任意）",
```

Call sites pass their existing account-language equivalents `已儲存的裝置行程`, `資料來源`, `在新分頁開啟` and `調整路線及站點名稱（可選）`. The new top link uses `Saved device trips`. The existing bottom link keeps `View saved device trips`, so two actions with the same destination do not share one accessible name.

- [ ] **Step 1: Write failing copy, planner and focus tests**

In `tests/traveller-copy.test.mjs`, assert the four Japanese mappings above through `travellerCopy`.

In `tests/e2e/studio-trip-draft.spec.ts`, add a Japanese Nara case at `390 × 844` and `360 × 800`. Before saving, assert:

- The `確認済みのルート` region shows the route title once, the city, an ordered stop list and a separate `移動案内` list containing the three rail directions.
- The source link's visible text is the article title. Its accessible name includes `新しいタブで開く`, its href is the original Kinnso.ai article URL and it has `target="_blank"` and `rel` containing `noopener` and `noreferrer`. The raw article URL is absent from visible body text and from the source link label.
- `Saved device trips` is linked to the account trip index and appears before the form fields. The existing `View saved device trips` action remains in the save panel. `Adjust route and stop names (optional)` is a closed `details` element. The inputs inside still contain the starter values.
- Opening the disclosure and changing the stop order or day title, then confirming and saving, stores those edits in the same device draft identity while preserving `出典` credit at the start of the first stop note.
- The save button and its `View saved device trips` return action share the `.cs-save-panel` action group. After scrolling each into view, its centre point resolves to the control or its child rather than `.k-bottom-nav`. Document width never exceeds the viewport.
- Immediately after a confirmed save, the `この端末だけの下書き` heading is focused and the existing saved-status message is near the top of the editor.

Repeat the overflow, source-title wrapping and save/consent reachability checks at a `195 × 422` viewport, which represents `390 × 844` at 200% zoom. Keep the controls in normal flow and assert neither the confirmation checkbox nor either action is clipped.

Extend the existing unavailable Japanese starter test to assert there is no optional route-adjustment disclosure, the multi-day fields remain visible and `旅程を確認` remains the next step. Keep the existing English and Hong Kong Chinese blank-planner cases intact.

- [ ] **Step 2: Run the copy test and the focused starter browser tests, then confirm they fail**

Run:

`node --experimental-strip-types --test tests/traveller-copy.test.mjs`

Expected: FAIL because the new Japanese mappings are absent.

Run from `apps/journeys` on a clean local build:

`node node_modules/@playwright/test/cli.js test --config=playwright.home.config.ts tests/e2e/studio-trip-draft.spec.ts`

Expected: FAIL because the source URL is printed, route fields are always expanded, actions are not grouped and the saved heading does not receive focus.

- [ ] **Step 3: Rebuild the ready-starter branch**

In `TripDraftHandoff.tsx`:

1. Add a `Saved device trips` link in a `.cs-planner-return` row directly beneath the planner heading so it is available before and after saving. Move the existing `View saved device trips` link into the save panel described below so it remains a distinct secondary action. Both use the same trip-index href and retain guard interception.
2. When `starterPreview` exists, render a `cs-starter-summary` region named with the existing `Reviewed route` label. Show the route title as its heading, the city once, the existing ordered stops, a separate directions list when supplied, and the localized `Source` label followed by the article-title link. Give the source link `target="_blank"`, `rel="noopener noreferrer"` and an accessible name containing the article title and `Opens in a new tab`. Keep only one `Opening this route saves nothing...` message.
3. Keep the existing `preview.note` and `reviewStarterTripSave` input unchanged so the stored source credit and validation digest remain identical.
4. Render the trip title, date, time-zone and note fields as today. Move the starter's prefilled `Day title` and `Stops, one per line` fields into a closed native `<details className="cs-route-adjustments">` with the localized summary. Keep the existing one-day stop limit guidance inside it. A blank manual plan, trip-intent plan and unavailable-starter fallback keep the current expanded multi-day controls, field order and `Review itinerary` step.
5. Render the existing storage warning, confirmation checkbox, save button and moved `View saved device trips` link in one `.cs-save-panel` normal-flow section. Remove the old standalone link below the conditional form so it appears once. Use a scoped identifier for the warning/confirmation description. Keep the button disabled until the explicit checkbox is selected. For manual plans, show this panel only after the existing itinerary preview is created.
6. In the parent `AccountTripDraftHandoff`, pass `focusHeading` to the `GuestPlanner` shown after a confirmed save. Only confirmed saves mount that editor in this flow.

In `GuestPlanner.tsx`, move the existing `role="status"` saved-state element directly beneath the device-editor heading. Add the optional `focusHeading` prop, make the heading programmatically focusable and focus it once on mount only when the prop is true. Do not change storage, delete, import, shelf or save callbacks.

Append readable `.cs-*` rules to `workroom.css` for the summary card, two-column desktop route lists, stacked narrow layout, linked source title, disclosure summary, save panel and narrow full-width actions. Use the existing narrow breakpoint, intrinsic widths and `overflow-wrap` only where needed. Do not add fixed positioning.

- [ ] **Step 4: Run the copy test and focused browser suite, then confirm they pass**

Run:

`node --experimental-strip-types --test tests/traveller-copy.test.mjs`

Expected: PASS.

Run:

`node node_modules/@playwright/test/cli.js test --config=playwright.home.config.ts tests/e2e/studio-trip-draft.spec.ts`

Expected: PASS for the new starter layout, focus and existing manual-planner cases.

- [ ] **Step 5: Update the connected browser helper for the collapsed starter fields**

In `tests/e2e/helpers/connected-journey-browser.ts`, add the localised disclosure summary to the `workroom` tables. In `saveInitialDraft`, assert the `details` is closed, click its summary before reading `Stops, one per line`, then assert the prefilled stops match `city.stops`. Keep the manual-plan selectors untouched.

- [ ] **Step 6: Run type checking and commit**

Run: `npm run typecheck`

Expected: PASS.

```bash
git add apps/journeys/app/workroom/TripDraftHandoff.tsx apps/journeys/app/travel/GuestPlanner.tsx apps/journeys/app/workroom/workroom.css apps/journeys/lib/studio/traveller-copy.ts apps/journeys/tests/traveller-copy.test.mjs apps/journeys/tests/e2e/studio-trip-draft.spec.ts apps/journeys/tests/e2e/helpers/connected-journey-browser.ts
git commit -m "Make reviewed starter planning clear on mobile"
```

---

### Task 3: One explicit saved-device shelf on `/trips`

**Files:**
- Modify: `apps/journeys/app/travel/ImportPreview.tsx`
- Modify: `apps/journeys/app/travel/TripWorkspace.tsx`
- Modify: `apps/journeys/app/travel/workbench.css`
- Modify: `apps/journeys/tests/device-import-preview.test.mjs`
- Modify: `apps/journeys/tests/trip-workflow-recovery.test.mjs`
- Modify: `apps/journeys/tests/anonymous-device-preview.test.mjs`
- Modify: `apps/journeys/tests/e2e/content-first-wave.spec.ts`
- Modify: `apps/journeys/tests/e2e/device-draft-navigation.spec.ts`
- Modify: `apps/journeys/tests/e2e/helpers/connected-journey-browser.ts`
- Modify: `apps/journeys/tests/e2e/helpers/traveller-pilot-fixture.ts`
- Modify: `apps/journeys/tests/e2e/studio-trip-draft.spec.ts`
- Modify: `apps/journeys/tests/e2e/traveller-pilot-connected.spec.ts`
- Modify: `apps/journeys/tests/e2e/trip-intent-loop.spec.ts`
- Modify: `apps/journeys/tests/e2e/u01-guide-import.spec.ts`

**Interfaces:**
- Keeps `ImportPreview({actorId}: {actorId: string | null})` as the only device-draft shelf on `/trips`.
- Produces the shelf heading `Saved on this device` (`已儲存在此裝置`), the explicit read button `Show saved trips` (`顯示已儲存的行程`) and one row per copy accepted by `restorableDeviceDrafts`.
- Each row keeps the existing title and shows day count and start date when set. It has two buttons:
  - Visible `Continue editing`, with accessible name `Continue editing · ${trip.title}` (`繼續編輯 · ${trip.title}`), which mounts `GuestPlanner` directly with `focusHeading`.
  - Visible `Review for account import`, with accessible name `Review for account import · ${trip.title}` (`核對匯入帳戶 · ${trip.title}`), which selects the existing import preview and confirmation or sign-in path.
- Retains `Preview this device’s current demo account`, `Local import status`, existing confirmation labels and the existing editor callback identities.

- [ ] **Step 1: Write failing shelf tests**

In `tests/device-import-preview.test.mjs`, update the component harness so it can use English or Hong Kong Chinese copy and its button lookup matches `aria-label` before visible children. Replace the old `Preview device-only drafts` action with `Show saved trips`. Add or rename assertions for:

```js
assert.equal(view.reads(), 0);
assert.equal(view.nodes().some(el => el.props?.children === 'Saved on this device'), true);
assert.equal(view.nodes().some(el => el.props?.children === 'Preview device-only drafts'), false);
```

After clicking `Show saved trips`, assert the list exposes `Continue editing · ${row.title}` and `Review for account import · ${row.title}`. Clicking `Continue editing` must mount `GuestPlanner` with the exact copy and actor, preserve `guest-one`, clear any earlier import preview and perform zero requests. Saving through the supplied callback returns to the updated row without opening an import preview.

Add a separate review test: click `Show saved trips`, then `Review for account import · ${row.title}`, then assert the existing signed-in confirmation or signed-out sign-in link appears. No import request occurs before explicit confirmation.

Retain and adapt the existing corrupt-copy, incomplete-copy, large-copy, account-change, confirmation-bound-to-actor, duplicate-receipt and reread tests to the new direct actions. For a failed `Show saved trips` reread, assert any earlier preview and confirmation are cleared immediately.

In `tests/trip-workflow-recovery.test.mjs`, change the two device-read lease tests from `Preview device-only drafts` to `Show saved trips`. Keep the demo-account import cases unchanged.

In `tests/anonymous-device-preview.test.mjs`, return an ordered flattened tree from the `TripWorkspace` harness. Assert:

- With no actor and no trip id, the page `h1` comes first, then the saved-device slot containing `ImportPreview`, then the sign-in prompt and link.
- With an actor and no trip id, account trip content precedes the saved-device slot.
- With an actor that has become invalid, the same saved-device slot remains mounted and hidden with `actorId: null`.
- With a trip id, no unrelated `ImportPreview` is rendered.

Also assert the signed-out and signed-in trees keep the saved-device slot at the same child position with a stable key so the editor is not remounted during sign-in.

- [ ] **Step 2: Run the focused component tests and confirm they fail**

Run:

`node --experimental-strip-types --test tests/device-import-preview.test.mjs tests/trip-workflow-recovery.test.mjs tests/anonymous-device-preview.test.mjs`

Expected: FAIL because the old preview sequence and placement still exist.

- [ ] **Step 3: Consolidate the shelf in `ImportPreview.tsx`**

Replace the section heading and initial device action with the `Saved on this device` heading, the shared-browser sentence and `Show saved trips`. Keep the demo-account preview button as a separate control.

After the explicit read, render one list of valid copies with title, day count and optional start date. Remove the title-as-selection button and the separate `Edit this saved device draft` button. Implement two per-row handlers:

1. Direct edit clears import state and sets `editing` and `editorActor` for that copy. Pass `focusHeading` to `GuestPlanner`. It performs no account request, creates no new copy and does not generate a preview.
2. Import review sets the existing `selectedDevice` and `preview` values. It retains the existing preview, owner confirmation, sign-in return and replay logic.

When direct editing saves, update the row in place and return to the shelf with the existing saved message. When deletion completes, remove only the selected row. On a new `Show saved trips` read, clear preview and confirmed receipts before starting the read so a failure cannot expose an older preview. Preserve the existing busy guard that disables another read while an editor is active.

Keep all messages tied to the existing `Local import status` live region. Use the exact English and Hong Kong Chinese strings from the Interfaces block.

- [ ] **Step 4: Place the shelf at the right `/trips` position without remounting it**

In `TripWorkspace.tsx`, split the guest branch's heading from its sign-in prompt and render the index as a keyed child array. For `!id`:

```text
signed out: guest heading -> saved-device slot -> sign-in prompt
signed in:  account trip area -> saved-device slot
```

Keep the saved-device slot at the same keyed position and keep `ImportPreview` as its child in both states. Retain the `hidden` state while `actorId` exists but `accountValid` is false. When an `id` is open, keep the current account or guest trip view and omit the shelf. Do not change account trip, deep-link or recovery behaviour.

In `workbench.css`, add readable rules for the shelf heading, introductory copy, list, row metadata and action group. Present the list as simple cards without nested interactive title controls. On narrow screens make `Continue editing` full width, keep the secondary review action reachable below it and retain the 44-pixel target minimum. Avoid fixed positioning and horizontal overflow.

- [ ] **Step 5: Update browser flows for direct edit versus account import**

Apply this replacement everywhere the old sequence is used in the listed e2e files:

```text
Old preview -> title -> Edit this saved device draft
New Show saved trips -> Continue editing · title

Old preview -> title -> Confirm import to this account
New Show saved trips -> Review for account import · title -> Confirm import to this account
```

For an invalid copy that was previously selected, previewed, then edited, go directly to `Continue editing · title`. The editor remains the repair path. For a valid copy selected only to preview an import, use `Review for account import · title` and keep every existing preview, sign-in-return and confirmation assertion.

In `connected-journey-browser.ts`, replace the old heading, preview and edit labels with `Saved on this device`, `Show saved trips` and `Continue editing` for English and the matching Hong Kong Chinese strings. Keep the Japanese outer `/trips` shell in English. `openSavedDraftForEditing` must click `Continue editing · ${title}` directly, then wait for the existing device-editor heading and saved-status test id.

In `studio-trip-draft.spec.ts`, centralise the repeated shelf clicks in small local helpers for `Show saved trips`, `Continue editing` and `Review for account import` so English and Hong Kong Chinese cases stay readable. Update every old occurrence rather than retaining fallback labels.

Verify no old shelf actions remain in tests:

`rg -n "Preview device-only drafts|預覽裝置草稿|Edit this saved device draft|編輯此已保存的裝置草稿" tests`

Expected: no matches. The historical words may remain in the design and plan documents only.

- [ ] **Step 6: Run the focused component tests and confirm they pass**

Run:

`node --experimental-strip-types --test tests/device-import-preview.test.mjs tests/trip-workflow-recovery.test.mjs tests/anonymous-device-preview.test.mjs`

Expected: PASS.

- [ ] **Step 7: Run type checking and commit**

Run: `npm run typecheck`

Expected: PASS.

```bash
git add apps/journeys/app/travel/ImportPreview.tsx apps/journeys/app/travel/TripWorkspace.tsx apps/journeys/app/travel/workbench.css apps/journeys/tests/device-import-preview.test.mjs apps/journeys/tests/trip-workflow-recovery.test.mjs apps/journeys/tests/anonymous-device-preview.test.mjs apps/journeys/tests/e2e/content-first-wave.spec.ts apps/journeys/tests/e2e/device-draft-navigation.spec.ts apps/journeys/tests/e2e/helpers/connected-journey-browser.ts apps/journeys/tests/e2e/helpers/traveller-pilot-fixture.ts apps/journeys/tests/e2e/studio-trip-draft.spec.ts apps/journeys/tests/e2e/traveller-pilot-connected.spec.ts apps/journeys/tests/e2e/trip-intent-loop.spec.ts apps/journeys/tests/e2e/u01-guide-import.spec.ts
git commit -m "Give saved device trips one direct return path"
```

---

### Task 4: Connected mobile, privacy and boundary acceptance

**Files:**
- Modify: `apps/journeys/tests/e2e/studio-trip-draft.spec.ts`
- Modify: `apps/journeys/tests/e2e/creator-workspace.spec.ts`
- Modify: `apps/journeys/tests/e2e/helpers/connected-journey-browser.ts`
- Modify: `apps/journeys/tests/e2e/connected-journey.spec.ts` only if a test title or scenario declaration needs to reflect the verified behaviour

**Interfaces:**
- Consumes: Task 1 card attributes, Task 2 `focusHeading` and disclosure summary, and Task 3 `Show saved trips` / `Continue editing` flows.
- Produces: browser evidence that the real rendered card styles, oriented planner layout, explicit privacy step, direct return, focus and connected journeys agree. No product interface is added in this task unless a failing acceptance check reveals a regression.

- [ ] **Step 1: Add public-card and signed-out shelf browser assertions**

In `creator-workspace.spec.ts`, extend `checkPublicStarter` to assert the traveller plan link precedes the creator link in DOM order, its computed background is filled, the creator link is not filled and both keep their existing href and accessible descriptions. At a narrow viewport assert the plan link and source title stay inside the document width.

In `studio-trip-draft.spec.ts`, add a signed-out `/en/trips` case after creating one manual device draft. Before choosing `Show saved trips`, assert the draft title is absent from the page text. Assert the `Saved on this device` heading precedes the sign-in link in DOM order. After the click, assert title, day count and start date appear with `Continue editing` and `Review for account import`. Choose direct edit, change the title and save, then assert the shelf returns with the updated title and no account import occurred. Choose `Continue editing` again and assert the editor heading is focused. Return to `/en/trips`, reveal the shelf again and choose the import-review action. Assert the existing sign-in return path appears without an import request.

- [ ] **Step 2: Strengthen the connected browser helper**

In `connected-journey-browser.ts`, use `openPublicStarter` to verify the traveller plan link is first, filled and followed by the quieter creator link. During each starter save, assert the reviewed-route summary and linked article title are present, the optional adjustments disclosure works and, wherever the mobile navigation is displayed, the save panel stays above it. After a confirmed save, assert the device-editor heading is focused.

In `openSavedDraftForEditing`, keep the existing signed-out and signed-in flows. Assert no draft title is visible before `Show saved trips`. After the explicit click, use `Continue editing · ${title}` directly. Keep every existing assertion for matching guides, booking date transfer, account import separation, no automatic booking, retained local identity and no v2 journey writes.

- [ ] **Step 3: Run the full local unit suite and static build**

Run from `apps/journeys`:

`npm test`

Expected: all Node tests pass.

`npm run typecheck`

Expected: PASS.

`npm run build`

Expected: source packaging and the production Next build pass.

- [ ] **Step 4: Run the focused browser suites on clean local targets**

Run from `apps/journeys`:

`node node_modules/@playwright/test/cli.js test --config=playwright.home.config.ts tests/e2e/studio-trip-draft.spec.ts`

Expected: desktop and mobile starter, return, recovery and focus cases pass.

`node node_modules/@playwright/test/cli.js test --config=playwright.public-entry.config.ts tests/e2e/trip-intent-loop.spec.ts`

Expected: the updated account-import path passes.

Run the updated connected helpers from the verified disposable local target only:

`node node_modules/@playwright/test/cli.js test --config=playwright.connected.config.ts tests/e2e/content-first-wave.spec.ts tests/e2e/device-draft-navigation.spec.ts tests/e2e/u01-guide-import.spec.ts tests/e2e/creator-workspace.spec.ts`

Expected: connected direct-edit, repair, import, withdrawal and public-card cases pass. If the environment cannot provide the usual connected services, record that coverage gap and do not substitute a production run.

Prepare the verified disposable connected journey, then run:

`node scripts/build-connected-local.mjs`

`node node_modules/@playwright/test/cli.js test --config=playwright.connected-journey.config.ts`

Expected: Nara, West Kowloon, Kuala Lumpur and closed-control journeys pass at their desktop and mobile viewports. No journey-flow writes occur with v2 off.

- [ ] **Step 5: Verify crawl and feature boundaries**

Run from `apps/journeys`:

`node --input-type=module -e "const {publicDiscoveryPaths}=await import('./tests/helpers/public-discovery-sitemap.mjs'); const paths=await publicDiscoveryPaths(false); if(paths.length!==415||new Set(paths).size!==415) throw Error('sitemap membership changed'); console.log(paths.length)"`

Expected: `415`.

Run:

`node --experimental-strip-types --test tests/discovery-index.test.mjs tests/editorial-starters.test.mjs tests/starter-trip.test.mjs tests/trip-intent-guides.test.mjs tests/booking-date-hint.test.mjs tests/journey-flow-events.test.mjs`

Expected: all pass, including the existing canonical, hreflang, robots, withdrawal, guide-date and gated-measurement assertions.

Inspect `git diff --name-only` for this branch. Expected: application and test changes only, with no migration, deployment configuration, capacity flag, signup, pilot, v2 tracking or SEO migration change.

- [ ] **Step 6: Commit any acceptance-test additions**

```bash
git add apps/journeys/tests/e2e/studio-trip-draft.spec.ts apps/journeys/tests/e2e/creator-workspace.spec.ts apps/journeys/tests/e2e/helpers/connected-journey-browser.ts apps/journeys/tests/e2e/connected-journey.spec.ts
git commit -m "Verify traveller-first cards and saved-trip return"
```

If no files in a path changed, omit that path from `git add`. Production promotion, a PR, merge or hosted verification remains a separate user decision.
