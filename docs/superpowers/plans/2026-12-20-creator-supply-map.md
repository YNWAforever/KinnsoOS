# Creator Supply Map and Published Guide Coverage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show authenticated creators which reviewed starter routes have eligible published-guide coverage and carry that factual supply context into the guide editor.

**Architecture:** Extract the existing exact published-guide read into one server helper used by both the traveller shelf and a new creator supply reader. The supply reader performs anonymous public reads, deduplicates shared Place sets, fails closed to `unavailable`, and feeds the existing server-rendered Studio shelf and client editor coverage projection. No schema, public API, traveller surface or tracking change is added.

**Tech Stack:** Journeys, Next.js server and client components, React, TypeScript, PostgreSQL/PostgREST, Node test runner, esbuild fixtures, Playwright, local Supabase/PostgreSQL.

**Spec:** `docs/superpowers/specs/2026-12-20-creator-supply-map-design.md`

## Global Constraints

- Work only in the isolated `codex/creator-supply-map-design-20261220` worktree. Work from `apps/journeys` for application commands.
- Production promotion, hosted migrations, push, PR and merge remain separate decisions. Keep signup disabled, the production traveller pilot closed, v2 tracking off, Kinnso.ai and Remix live and the SEO migration on hold.
- Booking remains request-only. Payments, paid scans, automatic publication, AI calls and new creator assignments stay off.
- Add no route, public API, MCP tool, catalogue field, sitemap entry, robots rule, canonical, hreflang or structured-data change. Keep the exact 415-path sitemap boundary.
- Add no database table, column, function or migration. Consume `public.kinnso_trip_guides_by_places` and the anonymous public guide reader as they exist.
- Supply status is public-content coverage for authenticated creator Studio pages. It does not depend on `KINNSO_TRIP_GUIDE_MATCHING_ENABLED`, enable traveller matching or promise a traveller shelf.
- Use only distinct reviewed Place UUIDs and current eligible published guide itineraries. Drafts, destination-only fallbacks, summary guides, private source briefs, traveller data and popularity signals do not count.
- A failed, malformed or uncertain read is `unavailable`. Never turn uncertain data into `uncovered` or `covered`, and never let supply failure block `Use this route`.
- The shelf stays English and Hong Kong Chinese while reviewed route, source and public guide text keeps its authored language. State is carried in text and links have specific accessible names.
- No analytics, counter, prompt, raw search term, provider call or new draft or publication side effect is introduced.
- Keep `apps/journeys/scripts/source-manifest.json` current for every new tracked application or test source file. Keep credentials, target identities and private evidence out of Git.

## Review Focus

1. An RPC outage, malformed row, invalid current version, missing public guide or missing creator handle must produce `unavailable` for that route while the existing `Use this route` link remains usable. Tasks 2–4 pin fail-closed status and the usable fallback shelf.
2. A guide must count only through current public exact matching with an active public creator, valid published itinerary and matching ranked version. Draft, future, withdrawn, demo, private-profile, inactive-creator and stale-version inputs must not create coverage. Task 2 preserves these checks in the shared helper and pins direct use with matching disabled.
3. Supply reads must occur only while server-rendering the existing authenticated creator inventory path, use only anonymous public reads, and never serialize reviewed Place UUIDs into the server-rendered shelf element. Task 4 pins authorization, no-read cases and serialization.
4. Within each existing language group, confirmed `uncovered`, `partial`, `covered` and `unavailable` routes sort in that order with recipe-order ties. A global outage preserves original order and shows one notice. Task 3 pins ordering and Task 4 pins groups, copy, links and outage rendering.
5. Editor supply context is display-only and server-prepared. Local draft edits change only draft counts, make no new network call, do not mutate the draft or readiness, and legacy routes without supply metadata remain compatible. Tasks 4–5 pin server projection and client behavior.

---

### Task 1: Verify the existing exact-match SQL on an owned disposable database

**Files:**
- Consumes: `supabase/migrations/20261219090000_kinnso_trip_guide_places.sql`, `supabase/tests/trip_guide_matches.sql`, `apps/journeys/scripts/verify-test-target.mjs`
- Produces: private runtime evidence under `.superpowers/sdd/2026-12-20-creator-supply-map/task-1-runtime.md`; no tracked code change

**Interfaces:**
- Consumes the exact-match RPC and rollback fixture already committed on this branch.
- Produces a verified local runtime result or an explicit prerequisite gap that blocks connected release readiness.

- [ ] **Step 1: Use only a verified owned disposable target**

Use the repository's guarded local rehearsal flow to start or select a disposable database owned by this worktree. Configure the target environment without printing credentials and run:

`node apps/journeys/scripts/verify-test-target.mjs`

Expected: `Isolated local test target verified`. Stop instead of substituting a hosted, shared, unidentified or sibling worktree's stack.

- [ ] **Step 2: Apply the existing candidate migrations and run the rollback fixture**

On that verified disposable target apply the repository migrations including `20261219090000_kinnso_trip_guide_places.sql`, then execute `supabase/tests/trip_guide_matches.sql` with the target's `psql -X -v ON_ERROR_STOP=1 -f`. The fixture owns a transaction and rolls back.

Expected: exit code 0, the SQL test block completes and the script rolls back. Re-confirm the target remains disposable and leave owned services stopped with the volume preserved.

- [ ] **Step 3: Record exact evidence or the environment gap**

Write the target verification outcome, command outcome and cleanup state to the ignored evidence file. If no verified owned target exists, record the exact missing prerequisite, mark connected release readiness blocked and continue only the local code tasks below. Do not alter the migration or fixture to bypass a runtime failure.

- [ ] **Step 4: Commit**

No commit for this task. The worktree stays clean.

---

### Task 2: Extract one shared exact published-guide reader

**Files:**
- Create: `apps/journeys/lib/seo/exact-guide-matches.ts`
- Modify: `apps/journeys/lib/seo/trip-guide-matches.ts`
- Test: `apps/journeys/tests/exact-guide-matches.test.mjs`
- Test: `apps/journeys/tests/trip-guide-matches.test.mjs`
- Modify: `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Consumes: existing `parseGuideMatchPlaceIds`, public guide projection, active creator lookup, `readPublicRows`, `readPublicGuide` and the platform `Environment` and `fetch`.
- Produces:

```ts
export type ExactPublicGuideMatch = PublicGuideCard & {
  match: { kind: 'saved_places'; matchedPlaceIds: string[] };
};

export type ExactPublicGuideRead = {
  status: 'ready' | 'partial' | 'empty' | 'unavailable';
  items: ExactPublicGuideMatch[];
  reservedIds: ReadonlySet<string>;
  fallbackAllowed: boolean;
  confirmedEmpty: boolean;
};

export async function readExactPublicGuides(
  placeIds: readonly string[],
  env: Environment,
  transport?: typeof fetch,
  options?: { limit?: number; now?: Date; strict?: boolean },
): Promise<ExactPublicGuideRead>;
```

- Normal reads default to `strict: false` and `limit: 3` and accept integer limits from 1 to 3. Strict reads default to and require `limit: 1`. Invalid options yield `unavailable` without a read.
- Canonical distinct requested IDs come from `parseGuideMatchPlaceIds`. An empty/invalid list returns `empty` without a backend call. A missing backend yields `unavailable`.
- The helper makes one anonymous RPC call with `p_limit: 25`. Normal reads reserve every valid ranked guide UUID before validating its metadata, even after the item limit. Strict reads reserve IDs through the first malformed row and stop there.
- Ranked status must be `draft` or `published` and version must be an integer from 1 through 2147483647. Only published, visible, non-demo guides with an active public creator, valid public handle and nonempty requested overlap qualify.
- The current anonymous itinerary must match the ranked version and verified creator UUID. Recheck its public handle and title against the same syntax, pilot and demo exclusions before returning the current title and handle. The distinct canonical intersection of current itinerary Place IDs with requested IDs must exactly equal the ranked matched set. Repetition, order and unrelated stops do not affect the comparison.
- Strict reads return `unavailable` on malformed ranking data before any creator or itinerary lookup. After creator filtering, stop at the first failed, missing, inconsistent or newly future-dated itinerary. Normal reads continue collecting survivors and retain the existing future-publication filter.
- `confirmedEmpty` is true only for an `empty` result after a completed ranking of fewer than 25 rows. Empty or invalid input and an exhausted full page without eligible items still return `empty` with `confirmedEmpty: false`.
- It returns eligible guides in database order, stops after `limit` validated items and never performs destination/city fallback. With survivors it returns `ready` or `partial` when any processed candidate was malformed. Without survivors, malformed candidates return `unavailable` with `fallbackAllowed: true`, while a successful zero-row read returns `empty` with `fallbackAllowed: true`.
- `fallbackAllowed` is false for invalid options, missing backend, RPC or creator lookup failures and invalid envelopes. The traveller shelf uses this flag to decide whether to try destination fallback. Studio ignores it and requires a validated representative or confirmed absence.
- `readTripGuideMatches` keeps its existing signature and flag/access behavior. It delegates exact rows to this helper. When the helper returns `unavailable` with `fallbackAllowed: false`, the matcher returns its existing unavailable shelf without fallback. When exact candidates were malformed but the RPC completed (`fallbackAllowed: true`), the matcher marks the shelf malformed and continues its existing destination fallback while excluding every `reservedIds` entry. A valid destination fallback can therefore survive as `partial`, and no valid fallback leaves `unavailable`, preserving all existing traveller shelf tests and metadata.

- [ ] **Step 1: Write direct failing exact-reader tests**

Create `tests/exact-guide-matches.test.mjs` with a loopback fake backend in the style of `trip-guide-matches.test.mjs`. Assert `readExactPublicGuides([placeB, placeA, placeA], env, fetch, {limit: 1, now})` sends `{p_place_ids: [placeA, placeB], p_limit: 25}`, returns one match in database order and requires no matching flag. Add assertions for:

```js
assert.deepEqual((await readExactPublicGuides(saved, env, db.fetch, {limit: 1})).items.map(i => i.id), [id(1)]);
assert.ok((await readExactPublicGuides(saved, env, db.fetch, {
  limit: 1,
  now: new Date('2026-12-20T00:00:00Z'),
})).reservedIds.has(id(99)));
```

The second fixture row has a valid ID but malformed metadata and must appear in `reservedIds` without becoming an item. Cover `ready`, `partial`, `empty`, malformed-only `unavailable` with `fallbackAllowed: true`, version expansion/mismatch, future current publication, withdrawal/null current guide, inactive or private creator, malformed handle, RPC outage and invalid `limit` with `fallbackAllowed: false`. Keep all existing `tests/trip-guide-matches.test.mjs` cases unchanged.

- [ ] **Step 2: Run the focused tests and confirm they fail**

Run: `node --experimental-strip-types --test tests/exact-guide-matches.test.mjs tests/trip-guide-matches.test.mjs tests/trip-guide-matches-api.test.mjs`

Expected: FAIL because `exact-guide-matches.ts` does not exist.

- [ ] **Step 3: Implement the shared helper and delegate exact matching**

Move the exact RPC row validation, public-card projection, active-creator check, ranked-version revalidation and reservation logic into `lib/seo/exact-guide-matches.ts` under the interface above. Keep one `candidateLimit = 25` source of truth for the helper. Do not add logging, credentials, caching or a second SQL query.

In `lib/seo/trip-guide-matches.ts`, keep the feature-flag and destination/city validation at entry. When requested IDs exist, call `readExactPublicGuides`. An `unavailable` result with `fallbackAllowed: false` returns the existing unavailable shelf without fallback. Otherwise append its items, mark `malformed` when the status is `partial` or malformed-only `unavailable`, retain every `reservedIds` entry and continue the existing fallback query when fewer than three items are present. Pass `reservedIds` into fallback filtering so malformed or racing exact IDs cannot reappear as destination cards. Leave the fallback query, recent ordering, candidate bound and legacy public response behavior unchanged.

- [ ] **Step 4: Run focused tests and type checking**

Run:

`node --experimental-strip-types --test tests/exact-guide-matches.test.mjs tests/match-place-ids.test.mjs tests/trip-guide-matches.test.mjs tests/trip-guide-matches-api.test.mjs tests/traveller-pilot-access.test.mjs`

Expected: PASS.

Run: `npm run typecheck`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/journeys/lib/seo/exact-guide-matches.ts apps/journeys/lib/seo/trip-guide-matches.ts apps/journeys/tests/exact-guide-matches.test.mjs apps/journeys/tests/trip-guide-matches.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "share exact published guide reads"
```

---

### Task 3: Add published coverage classification and server orchestration

**Files:**
- Create: `apps/journeys/lib/studio/starter-supply.ts`
- Create: `apps/journeys/lib/studio/starter-supply.server.ts`
- Test: `apps/journeys/tests/starter-supply.test.mjs`
- Test: `apps/journeys/tests/starter-supply-server.test.mjs`
- Modify: `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Consumes Task 2's `ExactPublicGuideMatch` and `readExactPublicGuides`, `parseGuideMatchPlaceIds`, `uuid` and `PublicLanguage`.
- `starter-supply.ts` is client-safe and exports:

```ts
export type StarterPublishedGuide = {
  id: string;
  title: string;
  creatorHandle: string;
};

export type StarterPublishedCoverage =
  | { status: 'uncovered'; matchedStopCount: 0; totalStopCount: number }
  | { status: 'partial' | 'covered'; matchedStopCount: number; totalStopCount: number; guide: StarterPublishedGuide }
  | { status: 'unavailable' };

export function classifyStarterPublishedCoverage(
  stopPlaceIds: readonly string[],
  guide: (StarterPublishedGuide & { matchedPlaceIds: readonly string[] }) | null,
): StarterPublishedCoverage;

export function sortStarterSupply<T extends { publishedCoverage: StarterPublishedCoverage }>(items: readonly T[]): T[];
export const starterSupplyCopy: Record<'en' | 'zh-HK', {
  coverageNote: string;
  shelfUnavailable: string;
  viewGuide: string;
  status: (coverage: StarterPublishedCoverage) => string;
  guideLabel: (title: string) => string;
}>;
```

- `sortStarterSupply` returns a new array ordered `uncovered`, `partial`, `covered`, `unavailable`, retaining input index for ties. `starterSupplyCopy.status` produces the exact text below.
- `classifyStarterPublishedCoverage` canonicalizes distinct valid stop IDs. Invalid/empty stop sets or an invalid guide/matched list return `unavailable`. `null` with a valid stop set returns `uncovered`. Every supplied matched ID must belong to the stop set. Intersection count `0` with a supplied guide is invalid and returns `unavailable`; `0 < count < total` returns `partial`; `count === total` returns `covered`.
- `starter-supply.server.ts` exports:

```ts
export type StarterSupplyInput = {
  key: string;
  locale: PublicLanguage;
  placeIds: readonly string[];
};
export type StarterSupplyLookup = (placeIds: readonly string[]) => Promise<StarterPublishedCoverage>;

export function starterSupplyId(key: string, locale: string): string;
export async function readStarterPublishedCoverage(
  routes: readonly StarterSupplyInput[],
  lookup: StarterSupplyLookup,
): Promise<ReadonlyMap<string, StarterPublishedCoverage>>;
export function publicGuideCoverageLookup(
  env?: Environment,
  transport?: typeof fetch,
  now?: Date,
): StarterSupplyLookup;
```

- `starterSupplyId(key, locale)` returns `key + ':' + locale`.
- `readStarterPublishedCoverage` canonicalizes each route's Place set without mutating input. Invalid/empty sets map directly to `unavailable` without calling the lookup. Routes sharing the same sorted Place set share one lookup call and result. At most four unique lookups run concurrently. Any thrown lookup maps that unique set to `unavailable`.
- `publicGuideCoverageLookup` captures the supplied/default `now` once and calls `readExactPublicGuides(placeIds, env, transport, {limit: 1, strict: true, now})`. A `ready` result with exactly one valid item classifies that item. Only `empty` with `confirmedEmpty: true` classifies `null` as `uncovered`. Every other result, including a missing public handle, maps to `unavailable`. It does not inspect `KINNSO_TRIP_GUIDE_MATCHING_ENABLED`.

- [ ] **Step 1: Write failing pure and orchestration tests**

Create `tests/starter-supply.test.mjs`. Assert distinct counting, extra guide stops allowed, `partial` versus `covered`, invalid route/guide data, no mutation, stable status sorting and both copy locales. Include:

```js
assert.deepEqual(classifyStarterPublishedCoverage([placeA, placeA, placeB], {
  id: guideId, title: 'Temple walk', creatorHandle: 'named-creator',
  matchedPlaceIds: [placeB],
}), {
  status: 'partial', matchedStopCount: 1, totalStopCount: 2,
  guide: {id: guideId, title: 'Temple walk', creatorHandle: 'named-creator'},
});
```

Create `tests/starter-supply-server.test.mjs`. With deferred lookups assert shared Place sets call once, route ID order/sets are preserved, invalid routes do not call the lookup, concurrency never exceeds four across seven unique sets and a rejected lookup yields only `unavailable`. Use a loopback fake public backend to verify the real lookup ignores a false matching flag, calls the exact RPC once with `p_place_ids` and `p_limit: 25`, classifies `covered`/`partial`/`uncovered`, revalidates the ranked version through `kinnso_guide`, and maps RPC errors, malformed rows, version mismatch and missing handles to `unavailable`.

- [ ] **Step 2: Run focused tests and confirm they fail**

Run: `node --experimental-strip-types --test tests/starter-supply.test.mjs tests/starter-supply-server.test.mjs`

Expected: FAIL because the two modules do not exist.

- [ ] **Step 3: Implement the pure model and server reader**

Implement `starter-supply.ts` with no Node-only imports so the editor can safely import its types and copy. Use `parseGuideMatchPlaceIds` for canonical distinct IDs and `uuid` for guide identity.

Implement `starter-supply.server.ts` with a small fixed worker pool of four over unique canonical Place-set keys. Store only in-memory promises/results for this render and discard them when complete. `publicGuideCoverageLookup` delegates all eligibility to Task 2's helper and performs no own database query.

Exact `starterSupplyCopy` values:

- English: `coverageNote: 'Published coverage reflects current eligible public guides and does not measure demand.'`; `shelfUnavailable: 'Published guide coverage is temporarily unavailable. You can still start a private guide from any reviewed route.'`; `viewGuide: 'View published guide'`; uncovered `No eligible published guide yet`; partial `Best eligible guide covers ${count} of ${total} reviewed stops`; covered `Eligible published guide covers all ${total} reviewed stops`; unavailable `Published guide coverage could not be checked`; `guideLabel(title): 'View published guide: ' + title`.
- Hong Kong Chinese: `coverageNote: '已發布涵蓋情況反映目前符合資格的公開攻略，並不代表需求。'`; `shelfUnavailable: '已發布攻略涵蓋情況暫時未能核對。你仍可從任何已核對路線建立私人攻略。'`; `viewGuide: '查看已發布攻略'`; uncovered `暫未有符合資格的已發布攻略`; partial `最符合的已發布攻略涵蓋 ${total} 個已核對站點中的 ${count} 個`; covered `已發布攻略涵蓋全部 ${total} 個已核對站點`; unavailable `暫時未能核對已發布攻略涵蓋情況`; `guideLabel(title): '查看已發布攻略：' + title`.

- [ ] **Step 4: Run focused tests and type checking**

Run: `node --experimental-strip-types --test tests/exact-guide-matches.test.mjs tests/starter-supply.test.mjs tests/starter-supply-server.test.mjs`

Expected: PASS.

Run: `npm run typecheck`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/journeys/lib/studio/starter-supply.ts apps/journeys/lib/studio/starter-supply.server.ts apps/journeys/tests/starter-supply.test.mjs apps/journeys/tests/starter-supply-server.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "classify published guide supply"
```

---

### Task 4: Turn the authenticated Studio starter shelf into the supply map

**Files:**
- Modify: `apps/journeys/app/[locale]/[[...route]]/StarterShelf.tsx`
- Modify: `apps/journeys/app/[locale]/[[...route]]/starter-shelf.module.css`
- Modify: `apps/journeys/lib/studio/starter-coverage.ts`
- Modify: `apps/journeys/tests/creator-starter-shelf.test.mjs`
- Modify: `apps/journeys/tests/e2e/creator-workspace.spec.ts`

**Interfaces:**
- Consumes Task 3's `readStarterPublishedCoverage`, `publicGuideCoverageLookup`, `starterSupplyId`, `sortStarterSupply` and `starterSupplyCopy`.
- `StarterCoverageRoute` gains optional `publishedCoverage?: StarterPublishedCoverage`. Production server projections always populate it; legacy isolated fixtures may omit it.
- `renderStarterShelf(locale: 'en' | 'zh-HK', lookup?: StarterSupplyLookup): Promise<ReactNode>` and `readStarterCoverageRoutes(lookup?: StarterSupplyLookup): Promise<StarterCoverageRoute[] | undefined>` keep their existing production call sites. When `lookup` is omitted they use `publicGuideCoverageLookup()`; the optional argument exists so server-render tests can supply deterministic outcomes.
- `readStarterGroups` and all inventory validation remain authoritative. Supply work begins only when validated items exist.

- [ ] **Step 1: Extend server-render tests with deterministic supply outcomes**

In `tests/creator-starter-shelf.test.mjs`, pass a fake `StarterSupplyLookup` to the loaded server functions. Wrap them for the page fixture as `(locale) => renderStarterShelf(locale, lookup)` and `() => readStarterCoverageRoutes(lookup)` so calls made by `page.tsx` use the same deterministic outcomes. Record lookup calls. Configure at least Japanese, English and Traditional Chinese outcomes so each language group contains multiple states, including an uncovered route before a covered route that appears later in recipes and equal-state routes retaining recipe order. Keep tests for unavailable inventory, empty inventories, editor projection, unauthorized/no-read routes and server fallback.

Add assertions that the rendered English and Hong Kong Chinese shelf contains the new note, exact status text from Task 3, public guide title and `@handle`, and an anchor:

```js
assert.ok(html.includes('href="/en/g/' + guideId + '"'));
assert.ok(html.includes('aria-label="View published guide: Published temple route"'));
```

Assert uncovered and unavailable cards contain no published-guide link. For a globally all-unavailable lookup, assert original recipe order, one `shelfUnavailable` notice, no per-card unavailable repetition and all nine `Use this route` links. For a mixed result, assert unavailable routes sort last within their group and show the per-card unavailable text. Assert serialized `starterShelf` still contains no reviewed Place UUID.

Assert `readStarterCoverageRoutes` returns the original recipe order with each route's `publishedCoverage`, returns `undefined` for unavailable inventory and makes no supply lookup for unauthorized, disabled or unrelated page paths. Update the editor expected projection in this same suite to include `publishedCoverage`.

- [ ] **Step 2: Run server fixture tests and confirm they fail**

Run: `node --experimental-strip-types --test tests/creator-starter-shelf.test.mjs`

Expected: FAIL because the shelf has no supply context, copy, sorting or links.

- [ ] **Step 3: Integrate supply into the server shelf and projection**

In `StarterShelf.tsx`, write one internal helper that receives validated groups and the lookup. Flatten each route to `{key, locale, placeIds: stops.map(stop => stop.id)}`, call `readStarterPublishedCoverage`, and attach `map.get(starterSupplyId(key, locale)) ?? {status: 'unavailable'}` to every item. Catch an unexpected orchestration failure and mark all attached routes `unavailable`; retain every `Use this route` link.

For `renderStarterShelf`, keep the current heading and language groups. Add `copy.coverageNote` under the heading. Determine whether every item is `unavailable`. If so, render `copy.shelfUnavailable` once and omit per-card status blocks while keeping original order. Otherwise sort each group with `sortStarterSupply`. Each card keeps its existing `lang`, language label, route title, ordered stops, source link and action. Add a status paragraph using `starterSupplyCopy[locale].status(item.publishedCoverage)`. For `partial` or `covered`, add one separated block with the guide title, `@creatorHandle` and `<Link href={'/' + locale + '/g/' + guide.id} aria-label={copy.guideLabel(title)}>{copy.viewGuide}</Link>`. `uncovered` and `unavailable` add no guide link.

For `readStarterCoverageRoutes`, use the attached unsorted groups and return `{key, locale, route, city, stops, publishedCoverage}` for each item. Do not pass raw matched Place IDs to rendered elements, props or keys.

In `starter-shelf.module.css`, add focused wrapping styles for the status, representative guide block and global notice using existing tokens. Keep the action's `margin-top: auto`, card layout, link focus outline, touch targets and narrow-screen wrapping.

- [ ] **Step 4: Update the connected creator browser expectations**

In `tests/e2e/creator-workspace.spec.ts`, update `checkShelf` to assert each isolated-fixture card keeps its language, stops, source and action and shows `No eligible published guide yet`. Keep the existing no-JavaScript shelf, 320-pixel layout, keyboard order, no-mutation and inactive-Place checks. Do not weaken a browser assertion to tolerate missing UI.

- [ ] **Step 5: Run focused tests and type checking**

Run:

`node --experimental-strip-types --test tests/starter-supply.test.mjs tests/starter-supply-server.test.mjs tests/creator-starter-shelf.test.mjs tests/creator-signin-redirect.test.mjs tests/pilot-page-entry.test.mjs`

Expected: PASS.

Run: `npm run typecheck`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/journeys/app/[locale]/[[...route]]/StarterShelf.tsx apps/journeys/app/[locale]/[[...route]]/starter-shelf.module.css apps/journeys/lib/studio/starter-coverage.ts apps/journeys/tests/creator-starter-shelf.test.mjs apps/journeys/tests/e2e/creator-workspace.spec.ts
git commit -m "show published guide coverage in Studio"
```

---

### Task 5: Add supply context to the editor and complete integrated verification

**Files:**
- Modify: `apps/journeys/app/travel/StarterCoverage.tsx`
- Modify: `apps/journeys/app/travel/starter-coverage.module.css`
- Modify: `apps/journeys/tests/starter-coverage-ui.test.mjs`
- Modify: `apps/journeys/tests/creator-starter-shelf.test.mjs`
- Modify: `apps/journeys/tests/e2e/creator-workspace.spec.ts`

**Interfaces:**
- Consumes Task 3's `StarterPublishedCoverage` and `starterSupplyCopy`, and Task 4's optional `StarterCoverageRoute.publishedCoverage`.
- `StarterCoverage` keeps its `{routes, payload}` props. It reads `href` and `t` from `useApp()`. Draft counts continue to come only from `reviewedStarterCoverage(routes, payload)`; published status comes only from `route.publishedCoverage`.
- A missing legacy `publishedCoverage` property renders the previous draft-coverage row with no supply claim. Every production route carries an explicit state, including `unavailable`.

- [ ] **Step 1: Write failing editor UI tests for both locales and all supply states**

Extend `tests/starter-coverage-ui.test.mjs`. For each English and Hong Kong Chinese case give routes explicit `publishedCoverage` values for `uncovered`, `partial`, `covered` and `unavailable`. Assert the covered route row always contains the existing draft count, then the exact localized supply text. For `partial` and `covered`, assert the row contains the public guide title and `@handle` and one link whose `href` is the draft's locale plus `/g/` and the guide ID, and whose accessible label contains the title. For `uncovered` and `unavailable`, assert no guide link. Assert rows where the draft has no overlap never appear even when their supply state is known.

Keep the existing assertion that the payload is unchanged, extend it to assert `routes` is unchanged and workspace fetch remains `assert.fail`, so local draft edits trigger no published-supply request. Keep a legacy route fixture without `publishedCoverage` and assert only the old draft-coverage copy appears. Add a negative test where a defined but malformed supply value renders the localized unavailable text with no guide link; `undefined` remains the only value that preserves draft-only rendering.

- [ ] **Step 2: Run the UI tests and confirm they fail**

Run: `node --experimental-strip-types --test tests/starter-coverage.test.mjs tests/starter-coverage-ui.test.mjs`

Expected: FAIL because rows omit published supply status and guide links.

- [ ] **Step 3: Render published supply separately in the editor panel**

In `StarterCoverage.tsx`, keep the existing heading and non-blocking explanation. Add a local runtime guard for the optional server-supplied `publishedCoverage`: `undefined` keeps legacy draft-only rendering, a valid typed state is preserved, and any defined malformed value becomes `{status: 'unavailable'}` without a guide link. For each route returned by `reviewedStarterCoverage`, render the existing route title and draft count, then when `route.publishedCoverage` exists render a separate status line from `starterSupplyCopy[locale].status(coverage)`. For validated `partial` and `covered`, render the public guide title, `@creatorHandle` and a normal Next `Link` using `href('g/' + guide.id)` with `aria-label={copy.guideLabel(title)}` and visible `copy.viewGuide`. For `uncovered` and `unavailable`, render no link. Do not mutate routes or payload, call fetch, change readiness, or add a button/form.

In `starter-coverage.module.css`, give each route row enough wrapping structure for the route name, draft count and supply status. Use block-level wrapping rather than shrinking text. Add a visible focus outline for the new guide link, preserve existing margins and ensure narrow screens wrap without horizontal overflow.

Update `creator-starter-shelf.test.mjs` only where its editor projection assertions need the new `publishedCoverage` property. Keep Task 4's server tests and all legacy/invalid inventory cases intact.

Also update the editor coverage assertion in `tests/e2e/creator-workspace.spec.ts` to expect `No eligible published guide yet` separately from the existing draft count. Keep the connected no-network requirement around local Place edits.

- [ ] **Step 4: Run all focused tests and confirm they pass**

Run:

`node --experimental-strip-types --test tests/exact-guide-matches.test.mjs tests/trip-guide-matches.test.mjs tests/trip-guide-matches-api.test.mjs tests/starter-supply.test.mjs tests/starter-supply-server.test.mjs tests/starter-coverage.test.mjs tests/starter-coverage-ui.test.mjs tests/creator-starter-shelf.test.mjs tests/creator-signin-redirect.test.mjs tests/pilot-page-entry.test.mjs`

Expected: PASS.

- [ ] **Step 5: Run full local verification**

Run:

```bash
npm test
npm run typecheck
npm run build
node --input-type=module -e "const {publicDiscoveryPaths}=await import('./tests/helpers/public-discovery-sitemap.mjs'); const paths=await publicDiscoveryPaths(false); if(paths.length!==415||new Set(paths).size!==415) throw Error('sitemap membership changed'); console.log(paths.length)"
node node_modules/@playwright/test/cli.js test --config=playwright.connected.config.ts tests/e2e/creator-workspace.spec.ts --list
git diff --check
```

Expected: full Node suite, typecheck and build pass. The sitemap prints `415`. Playwright discovers the creator workspace spec. No new route, API, migration, tracking or hosted change appears in the diff.

If a verified owned disposable target and configured browser are available, run:

`node node_modules/@playwright/test/cli.js test --config=playwright.connected.config.ts tests/e2e/creator-workspace.spec.ts --grep "private starter coverage follows local edits|creator shelf opens Japanese preview"`

Expected: both focused connected cases pass. If the target or browser is unavailable, record the exact environment gap and make no browser-pass or connected-publication claim. Never run against production or an unidentified stack.

- [ ] **Step 6: Commit**

```bash
git add apps/journeys/app/travel/StarterCoverage.tsx apps/journeys/app/travel/starter-coverage.module.css apps/journeys/tests/starter-coverage-ui.test.mjs apps/journeys/tests/creator-starter-shelf.test.mjs apps/journeys/tests/e2e/creator-workspace.spec.ts
git commit -m "show supply context in guide editor"
```

After the final task, run one independent whole-branch review. Preserve ignored evidence, keep production on hold and leave integration or publication for a separate decision.
