# Starter Discovery and Agent Handoff Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** — Help Japanese readers and ready creators find reviewed routes, then let personal agents retrieve those same routes and offer a link to Studio.

**Architecture** — One request-scoped resolver checks the current article edition and all ordered Places. Public cards, a server-rendered Studio section and the existing private preview consume that result. A later release adds a read-only catalogue projection and extends the existing aggregate search counters.

**Tech Stack** — Journeys, Next.js 16.3.8 App Router, React 19.2.4, TypeScript, Node 24, esbuild fixtures, Playwright Chromium and Supabase PostgreSQL.

**Spec** — [Approved design, December 18, 2026](../specs/2026-12-18-starter-discovery-design.md) at `97f23238`, based on production merge `b457cc2ad0dbb7b7161dd171467798a5d0261ee1`.

## Global Constraints

- Start Stage A development after plan approval. Keep the discovery wave, targets, controls and monitoring schedule intact. Production waits for the recorded 28-day decision and release approval.
- Keep voluntary signup disabled, the production traveller pilot closed and v2 tracking off. Booking stays request-only. Payments, paid scans and automatic publishing stay off. Preserve scheduled-job ownership.
- Keep Kinnso.ai and Remix live, Kinnso.ai article canonicals in place and SEO migration on hold. Preserve the exact 415 sitemap paths, robots, canonical, hreflang and indexing rules.
- Use the nine reviewed editions in `lib/editorial/starters.json`, including the six earlier entries in their existing order. Keep the starter-only fallback. Record missing published guides as a private supply gap.
- Keep Japanese content in the English Studio handoff. Defer full Japanese Studio localization, new recipes, city sections, shelf filters and search. Use existing pages and APIs. Stage A requires zero database changes in production.
- Preserve manual review, private draft and publication controls. Opening a link performs a read. Only the existing explicit **Start private draft** action can begin private autosave from a starter.
- Use existing aggregate sources and owned checks. Exclude raw queries, prompts, IPs, visitor and user identifiers from measurements. Keep test accounts, private evidence and credentials outside Git and source archives.
- Begin Stage B only after Stage A production acceptance and a separate owner decision. Require explicit approval for the hosted metrics function update and for Stage B release.

## Review Focus

1. A multi-city article can include both stop cities. A route spanning those cities must disappear at every entry point (A1, B2).
2. An empty filtered page or a missing Japanese label must never yield an unrelated or English route (A1, A2).
3. Keys repeat across Chinese editions. Preserve both cards and the exact content locale when a creator signs in or switches accounts (A3, A4).
4. A source can be withdrawn between preview and confirmation. Recheck the complete projection before placing content in the editor (A1, A4).
5. A valid empty search, an unreadable inventory and a historical starter counter require different handling, including during rollback (B1, B2).

---

## Working conventions

Use an isolated `codex/` branch per stage. Paths and commands below start in `apps/journeys` unless marked **root**. Read `AGENTS.md` and `node_modules/next/dist/docs/01-app/01-getting-started/05-server-and-client-components.md` before coding. Use `npm ci` with the checked-in lockfile in a fresh checkout. Add every new Journeys source or test file to `scripts/source-manifest.json` in the same commit. Use `git --literal-pathspecs add --` for bracketed paths. Stage only the files listed for each task, inspect `git diff --cached --check`, then commit with the indicated message. Require a fresh review of each task and the integrated stage if using subagents.

## Stage A — Make routes findable by people

### A1. Share edition and stop validation with the private preview

**Files** — Modify `lib/editorial/starters.ts`, `app/api/creator/guide-starter/route.ts`, `tests/editorial-starters.test.mjs` and `tests/creator-guide-starter.test.mjs`. Reuse `lib/editorial/archive.ts`, `lib/places/world.ts` and `lib/creators/guide-starter.ts`.

**Interfaces** — Export `ValidatedStarter = Plan & {stops: WorldPlace[], href: string}` and `StarterInventory = {status: 'ready', items: ValidatedStarter[]} | {status: 'unavailable', items: []}`. Add `readStarterInventory(locale: PublicLanguage, scope: {articles?: Reading[], placeId?: string, key?: string} = {}, env: Environment = process.env, transport: typeof fetch = fetch): Promise<StarterInventory>`. Use the existing `Environment` type from `lib/contracts/capabilities.ts`. Keep the results scoped to each request.

- [ ] Extend `curated editions` using the existing reversed `active` response. Add `two associated cities still reject a mixed route` using a fixture whose second stop belongs to a second city listed on the same article. Exercise the actual resolver through the endpoint, stubbing session, archive and Places inputs. Remove the endpoint fixture's stub of the entire resolver. Pin the following assertions in their respective cases.

```js
assert.deepEqual(valid.items[0].stops.map(p => p.id), recipe.placeIds)
assert.deepEqual(mixed, {status: 'ready', items: []})
assert.deepEqual(offline, {status: 'unavailable', items: []})
assert.deepEqual(await publicStarters('ja', [], undefined, env, active), [])
assert.equal(mixedPreview.status, 404)
assert.equal(offlinePreview.status, 503)
```

- [ ] Run `node --experimental-strip-types --test tests/editorial-starters.test.mjs tests/creator-guide-starter.test.mjs`. Expect a missing inventory export or the mixed-city route to be accepted.
- [ ] Implement `readStarterInventory` in `starters.ts`. For caller-supplied visible article rows use exactly that set, including `[]`. Otherwise call `readArchive(locale, env)` once. Treat thrown reads, `source === 'unavailable'` and upstream loss masked by `source === 'workspace'` as unavailable for imported starters. Apply `match` with exact ID, locale, original canonical and existing headline/newsroom rules. Respect all holds and withdrawals. Reject unrelated local originals. A valid snapshot with zero eligible plans returns ready-empty.
- [ ] Batch distinct exact IDs per locale through `searchWorldPlaces({locale, ids}, env, transport)`. Reconstruct stops by recipe ID order. Reject an entire recipe on empty or duplicate IDs, missing or inactive stops, missing localized names, a blank or over-200-character route or stop title, a missing city ID, unequal city IDs or a city absent from `article.cityIds`. Require `stop.language === locale`. In the inventory regression, check each city name against `world-data.json` for its exact locale so an English fallback cannot mask a missing translation. Return unavailable on failed inventory reads. Derive `href` only via `starterLink`.
- [ ] Keep `publicStarters(locale, articles, placeId?, env?, transport?)` as the array adapter. Narrow `resolveGuideStarter(key: string, locale: PublicLanguage, env?: Environment, transport?: typeof fetch): Promise<ValidatedStarter | null>` over the same inventory. Return null for ineligible entries and throw on unavailable reads for the endpoint's existing 503 handler. Supply `active` in positive resolver tests. In the route, retain actor, creator, parameter and private cache guards. Map verified stops directly to the existing `GuideStarter` response with one Places read.
- [ ] Rerun the focused command and `node --experimental-strip-types --test tests/editorial-archive.test.mjs tests/creator-draft-navigation.test.mjs tests/world-places.test.mjs`. Require green coverage for all nine, held/withdrawn, wrong locale, changed canonical, missing or inactive stop, mixed cities, outage, private 400/401/403/404/503 and changed-preview revalidation.
- [ ] Commit `Share validated starter routes across public cards and creator previews`.

### A2. Show Japanese cards only in the agreed locations

**Files** — Modify `app/[locale]/places/ArticleRoutes.tsx`, `app/[locale]/readings/page.tsx`, `tests/native-article-reader.test.mjs` and `tests/world-ui.test.mjs`. Exercise `app/[locale]/[[...route]]/ArticleSuggestions.tsx` and `app/[locale]/places/[slug]/page.tsx` through their existing calls.

**Interfaces** — Keep `renderArticleRoutes({locale, articles, placeId?})` and A1's `publicStarters` adapter. The page owns filter and pagination decisions.

- [ ] Replace the native-reader expectation that Japanese always skips the resolver. Retain a distinct Japanese directory fallback case for a valid article without a usable recipe. Add `Japanese routes respect exact Place membership and filtered first-page results` to the real page harness. Feed matching rows plus the local active-Places response. Assert the following on rendered HTML.

```js
assert.match(nara, /記事から旅のルートを組み立てる/)
assert.ok(nara.includes('/en/studio/guides/new?starter=nara-kofukuji-yakushiji-rail&amp;lang=ja'))
assert.ok(kualaLumpur.includes('starter=kuala-lumpur-klcc-merdeka-route&amp;lang=ja'))
assert.equal((nara.match(/id="route-heading"/g) ?? []).length, 1)
for (const html of excludedPages) assert.doesNotMatch(html, /id="route-heading"|[?&]starter=/)
```

- [ ] Run `node --experimental-strip-types --test tests/native-article-reader.test.mjs tests/world-ui.test.mjs`. Expect Japanese cards missing on eligible pages.
- [ ] Use a typed partial `PublicLanguage` label lookup. Return null before a lookup of Places when labels are absent. Copy the heading, `非公開ガイドを作成` and full English-editor disclosure from design §5.1 verbatim. Retain the source anchor, ordered Place links, accessible action label and note association.
- [ ] In Readings, require `query && page === 1 && (locale !== 'ja' || Boolean(q || city))` before calling the renderer. Keep `q || city ? items : rows` for the article input. The current parser returns a truthy object even on an unfiltered first page. This single caller adjustment preserves existing English and Chinese behavior.
- [ ] Rerun the focused command. Check both Japanese native articles, every matching Place, `q` alone, `city` alone and combined filters. Exclude unfiltered Japanese, page-only, invalid, unrelated, off-page and page-two results, city and home, and unrelated locales. Assert the six earlier editions plus West Kowloon still render with their existing links. Verify generic Place suggestions survive a missing route and withdrawn sources supply zero cards.
- [ ] Commit `Show Japanese starter routes on matching articles, Places and filtered Readings`.

### A3. Render the creator shelf on the server

**Files** — Create `app/[locale]/[[...route]]/StarterShelf.tsx`, `app/[locale]/[[...route]]/starter-shelf.module.css` and `tests/creator-starter-shelf.test.mjs`. Modify `app/[locale]/[[...route]]/page.tsx`, `app/travel/Workbench.tsx`, `app/travel/CreatorWorkspace.tsx`, `tests/creator-signin-redirect.test.mjs` and `scripts/source-manifest.json`.

**Interfaces** — Server helper `renderStarterShelf(locale: 'en' | 'zh-HK'): Promise<React.ReactNode>` consumes A1 inventory. Pass `starterShelf?: React.ReactNode` through Workbench to CreatorWorkspace with the same server actor binding as the existing workspace. Keep datasets and resolver imports on the server.

- [ ] Use the page loader from `tests/creator-signin-redirect.test.mjs`, `renderToStaticMarkup` for the server section and `workspaceHarness` for account transitions. Add `ready creators see nine distinct editions in language order` and `invalidating the session removes the shelf`. Assert against the full list in the approved JSON.

```js
assert.equal(new Set(hrefs).size, 9)
assert.deepEqual(hrefs.slice(0, 2), [
  '/en/studio/guides/new?starter=nara-kofukuji-yakushiji-rail&lang=ja',
  '/en/studio/guides/new?starter=kuala-lumpur-klcc-merdeka-route&lang=ja',
])
assert.deepEqual(locales, ['ja','ja','en','zh-tw','zh-tw','zh-HK','zh-HK','zh-HK','zh-HK'])
assert.equal(unauthorizedInventoryReads, 0)
assert.equal(afterInvalidation.includes('Reviewed starter routes'), false)
```

- [ ] Run `node --experimental-strip-types --test tests/creator-starter-shelf.test.mjs tests/creator-signin-redirect.test.mjs`. Expect the new shelf module or slot to be missing.
- [ ] In the catch-all page, after the sign-in redirect, resolve the section only for a non-demo request to exactly `studio` or `studio/guides` with connected creator capability and `actor?.roles.includes('creator')`. `currentActor()` verifies the session and `public.kinnso_actor()` grants creator only for active accounts. This matches `resumeStep('active', null, 0) === 'done'` and includes creators whose public profile is unpublished.
- [ ] Load `ja`, `en`, `zh-tw`, `zh-HK` once each, in parallel. Omit the entire shelf on any unavailable read and omit individual ineligible recipes on successful reads. Form three groups in Japanese, English and Traditional Chinese order. Preserve JSON order inside each group, including across both Chinese editions. Use `(key, locale)` for identity. Skip empty groups and an empty shelf.
- [ ] Render a named section, language labels, original-language titles and ordered stop lists, source links and uniquely named actions with `href` from A1. Use the exact labels, headings, notes and actions in §5.2, `contentLanguage` for localized text, visible keyboard focus and reflow at 320 CSS pixels. Keep the existing guide list and creation controls reachable. Limit props to rendered content.
- [ ] Forward the slot only while the current workspace actor matches the server actor. Show it for the eligible overview and list, suppress it on profile confirmation, errors, onboarding, invalidation, other routes and editors. Keep the server-authorized shelf in initial HTML while the normal profile read resolves. Use `router.refresh()` on successful setup in either eligible view to fetch the new creator role and shelf. Trigger the refresh only on the transition to ready. Preserve the editor's query and unsaved-draft guards.
- [ ] Rerun the focused command and `node --experimental-strip-types --test tests/creator-guide-list.test.mjs tests/creator-ssr-initial-state.test.mjs tests/creator-draft-navigation.test.mjs`. Require all green, including failure in just one inventory, wrong actor, late profile reply, demo, signed-out, guest, onboarding, both account languages and both Chinese links for each repeated key. Check that client bundles exclude `archive-data.json` and `world-data.json` using the esbuild metafile pattern in `tests/discovery-report.test.mjs`.
- [ ] Commit `Add a Japanese-first reviewed route shelf to ready creator workspaces`.

### A4. Prove the complete human handoff in an owned browser

**Files** — Extend `tests/e2e/creator-workspace.spec.ts` and `tests/creator-signin-redirect.test.mjs`. Create `tests/e2e/helpers/starter-fixture.ts` and register it in `scripts/source-manifest.json`. Scope native-article support to the connected local web server in `playwright.connected.config.ts`.

**Interfaces** — `installStarterFixture(): Promise<() => Promise<void>>` returns teardown. Reuse `completeManualOnboarding` and the current sign-in flow. Use the connected suite's existing single-worker Chromium project at loopback port 3495.

- [ ] Add `Japanese starter discovery survives sign-in and waits for confirmation` and `creator shelf opens Japanese preview and rejects a newly inactive stop`. Exercise both keys through the sign-in action test. Record guide mutations from the browser before opening the first link. Use `guideCount(): Promise<number>` in the spec to count persisted guides for the disposable creator before and after review. Initialize the account with `completeManualOnboarding`, then follow the article link in a fresh signed-out browser context.

```ts
await expect(page.getByRole('heading', {name: nara.route, exact: true})).toBeVisible()
await expect(page.getByRole('button', {name: 'Start private draft'})).toBeVisible()
expect(guideMutations).toEqual([])
expect(await guideCount()).toBe(before)
```

- [ ] Run `node --experimental-strip-types --test tests/creator-signin-redirect.test.mjs` and `npm exec playwright test -- --config=playwright.connected.config.ts creator-workspace.spec.ts --grep "Japanese|creator shelf"` with a verified disposable local target, current build and Chromium. Expect missing fixture or missing rendered route before fixture setup. Use `scripts/verify-test-target.mjs` before any fixture operation.
- [ ] Use local-only `KINNSO_NATIVE_ARTICLES_ENABLED=true` on the shared connected server. Use the bundled archive, the active Place row shape from `tests/e2e/helpers/traveller-pilot-catalog.ts`, and the sample gzip/digest format from `tests/editorial-copy.test.mjs` for the Japanese copies (source IDs 2255 and 476). Resolve the exact Place UUIDs and QIDs from the two checked-in data files for all nine recipes. Use the guarded local SQL connection for `editorial_copies`, whose service role has read access only. Insert only missing fixture rows on the verified disposable target. Reuse matching existing rows read-only, reject conflicts and clean up only owned rows on partial failure and in teardown. Choose a Place inserted by this run for the inactivation case. Keep live services and participant data out of the suite.
- [ ] Navigate through the actual Japanese article, Place and filtered Readings UI. Check the English-editor note, Japanese title and ordered stop links. Follow the CTA signed out, sign in, and confirm the exact `starter` and `lang=ja` survive. Find both routes independently from Studio and Guides, tab to the action, check narrow-screen reflow and inspect initial HTML as well as hydrated UI. Nara has two saved stops (`興福寺`, `薬師寺`) even though the title mentions stations. Kuala Lumpur has three. Inactivate an owned stop after preview, then press **Start private draft**. Expect a fresh read, rejection and zero guide writes. Verify unchanged data can be accepted explicitly into a private draft with zero publications.
- [ ] Run `npm run build` and rerun both focused commands. Run `node scripts/ci-evidence.mjs integration` and `node scripts/ci-evidence.mjs browser` on the verified connected setup. Require both named cases to execute, existing navigation and recovery to pass, and cleanup to succeed. The CI pilot-interest variants are disposable loopback fixtures only.
- [ ] Commit `Exercise Japanese starter discovery and private draft safeguards in Chromium`.

### A5. Review, dogfood and decide whether to release Journeys

**Evidence** — Use the existing private `discovery-wave-20261217/decision.md` under `C:/Users/laich/Documents/KinnsoOS/.local-private/journeys-seo-20261214/`. Keep this phase's records in a sibling `starter-discovery-20261218/` directory outside the worktree. The stage produces `human-checks.md` and `stage-a-release.md` privately.

- [ ] Run the common checks below on the final candidate and review the complete diff. Record revision, tests and outstanding defects. In an isolated environment, have an internal creator start from a Japanese article or Place, then independently from Studio, without supplying a starter URL. Record which route they found, whether they understood the English-editor note, whether they reached Japanese preview and the first repeated obstacle. Use `UNAVAILABLE` for missing evidence and `NOT_MEASURED_V2_OFF` for conversion, retention and cross-session attribution. Keep external participation and published-guide creation outside this test.
- [ ] Read the **recorded** decision. The checkpoint on **December 31, 2026 at 09:00 Hong Kong time** is for observation. The decision report is scheduled for **January 14, 2027 at 09:00 Hong Kong time**. A missing report keeps promotion on hold. Accept `CONTINUE`, `INCONCLUSIVE` or `ITERATE` with a written assessment of why the named gap is unrelated to starter discovery. `STOP_REVERT` or unresolved indexing, retrieval, safety or withdrawal defects require remediation or rollback and fresh review first.
- [ ] With publication and release approval, use the common staged release procedure. Check both Japanese routes and the seven other editions against current eligibility. Investigate any difference from nine and honor any real withdrawal. Verify the same public navigation and owned ready-creator read paths on the candidate. Positive write and failure injection tests belong on disposable infrastructure.
- [ ] After promotion, repeat the common checks for production and record acceptance. On failure, restore the previously verified Journeys deployment, rerun boundary checks and hold Stage B for review. Stage A has no hosted schema rollback.

## Stage B — Give agents the same reviewed routes

**Start condition** — Record Stage A production acceptance and explicit Stage B approval first. Use a fresh branch from accepted `main`. Keep the hosted database decision separate from local development and SQL tests.

### B1. Accept aggregate starter searches safely, including after rollback

**Files** — Modify `lib/discovery-metrics/contracts.ts`, `lib/discovery-metrics/write.ts`, `lib/discovery-metrics/report.ts`, `app/[locale]/ops/discovery/ReportView.tsx`, `tests/discovery-privacy.test.mjs` and `tests/discovery-report.test.mjs`. At **root**, add `supabase/migrations/20261218090000_discovery_starter_search.sql`, extend `supabase/tests/discovery_metrics.sql`, `.github/workflows/journeys.yml` and `scripts/journeys-workflow-test.mjs`. At implementation time use the next free later migration timestamp if the ledger has advanced.

**Interfaces** — Extend `Surface` with `starters`. Keep `safeEvents`, `parseReport`, `summarize`, `public.record_discovery_metrics(p_events jsonb) returns integer` and `public.get_discovery_metrics(integer)` signatures intact. This commit is a rollback target that understands starter rows before the fourth tool exists.

- [ ] Add `starter counts are search-only across writer and report` to both Node suites. Use existing fixture builders with English and Hong Kong Chinese rendering. Extend the rollback-only SQL test with both search events, rejection of content, returned-result rows and wrong events, and aggregate retrieval for 7, 28 and 90 days. Assert existing permissions and earlier counts independently.

```js
const search = {event:'api_search', source:'unknown', surface:'starters', locale:'ja', outcome:'ok', content:''}
assert.deepEqual(safeEvents([search]), [search])
assert.equal(safeEvents([{...search, content:'starter:nara-kofukuji-yakushiji-rail:ja'}]), null)
assert.equal(safeEvents([{...search, event:'api_result'}]), null)
assert.equal(summarize(parsed).tools.get('starters').total, 2)
assert.equal(resultPath({...search, event:'mcp_result', content:'q123'}), null)
```

- [ ] Run `node --experimental-strip-types --test tests/discovery-privacy.test.mjs tests/discovery-report.test.mjs` and the SQL command below before applying the new migration in the disposable stack. Expect valid starter searches to fail validation.
- [ ] Allow `starters` in `surfaces`, the search-only branch of `parseReport` and the bilingual tool names in `ReportView` (`Starter routes` / `起步路線`). Reject non-search events, `locale: 'none'`, nonempty content and starter result references in the appropriate writer/parser paths. Keep the six-field allowlist, `resultPath`, private report access and existing outcome totals. Verify RPC and API report parsing with mixed historical rows.
- [ ] Copy only the current writer definition from `supabase/migrations/20261213160000_discovery_metrics.sql` as `CREATE OR REPLACE FUNCTION`. Append `'starters'` only to the search page allowlist `('places','articles','guides')`. Preserve grants, search path, activation, result rules, atomic validation, retention and aggregation. Check the deployed function against the reviewed base before any hosted change. Leave unrelated schema and historical migrations intact.
- [ ] Run the rollback-only SQL test in the connected CI job alongside `pilot_interest.sql`, using the same verified disposable database. Add a workflow assertion for the file. On a local target, from `apps/journeys`, run the following command before and after the migration. It uses the existing target guard and the configured container.

```powershell
node --env-file=.env.test --input-type=module -e "import {verifyTestTarget} from './scripts/verify-test-target.mjs'; import {readFileSync} from 'node:fs'; import {execFileSync} from 'node:child_process'; const db=verifyTestTarget().dbContainer; execFileSync('docker',['exec','-i',db,'psql','-X','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],{input:readFileSync('../../supabase/tests/discovery_metrics.sql'),stdio:['pipe','inherit','inherit']})"
```

- [ ] Apply the additive migration on an owned stack with the earlier migrations applied. Use the same guarded command with the SQL input path changed to `../../supabase/migrations/20261218090000_discovery_starter_search.sql` or its reviewed later filename for the isolated before/after check. Also verify a fresh migration replay in connected CI. Rerun the SQL and focused commands and **root** `node --test scripts/journeys-workflow-test.mjs`. Expect SQL to finish at `ROLLBACK`, all assertions green, and existing report shapes readable. Inspect the migration diff against the prior function.
- [ ] Commit `Allow aggregate starter searches and preserve discovery report compatibility`. Record this revision privately for Stage B rollback testing.

### B2. Add one shared search to the JSON catalogue and MCP

**Files** — Modify `lib/agent-connect/catalog.ts`, `lib/agent-connect/public-catalog.ts`, `app/mcp/route.ts`, `lib/discovery-metrics/tools.ts`, `tests/agent-catalog.test.mjs`, `tests/agent-mcp.test.mjs` and `tests/discovery-tools.test.mjs`. Create `tests/agent-starters.test.mjs` and register it in `scripts/source-manifest.json`. Exercise `app/api/agent-catalog/route.ts` through its existing parser and handler.

**Interfaces** — Add `starters` to `CatalogKind` and `catalogKinds` after `places`. Keep `CatalogQuery`, `CatalogItem`, `CatalogResult` and `publicCatalogSearch` intact. Add `searchStarters(query: CatalogQuery, env: Environment, transport: typeof fetch): Promise<CatalogResult>` in `catalog.ts` using A1's `readStarterInventory(query.locale, {}, env, transport)`.

- [ ] Add `MCP and JSON return the same reviewed Japanese route` using the real bundled GET and POST handler pattern in `tests/agent-archive.test.mjs`. Supply owned archive and active-Places inputs and deny unexpected network access. The existing `agent-mcp` stub alone cannot prove matching. Pin these assertions for `q=奈良市`, with `nara` drawn from `starters.json`.

```js
assert.deepEqual(rpc.result.structuredContent, json)
assert.deepEqual(JSON.parse(rpc.result.content[0].text), json)
assert.deepEqual(json.items, [{
  id:'starter:nara-kofukuji-yakushiji-rail:ja', title:nara.route, city:'奈良市',
  url:'https://kinnso-os.vercel.app/en/studio/guides/new?starter=nara-kofukuji-yakushiji-rail&lang=ja',
  sourceUrl:'https://www.kinnso.ai/ja/articles/destinations/nara-things-to-do',
  language:'ja', summary:'興福寺 → 薬師寺', attribution:'Kinnso',
}])
assert.equal(empty.status, 'ready')
assert.deepEqual(empty.items, [])
assert.equal(offlineResponse.status, 503)
assert.equal(offlineRpc.result.isError, true)
```

- [ ] Run `node --experimental-strip-types --test tests/agent-starters.test.mjs tests/agent-catalog.test.mjs tests/agent-mcp.test.mjs tests/discovery-tools.test.mjs`. Expect unknown kind or missing fourth tool.
- [ ] Dispatch `starters` in `searchCatalog` before the existing Place and editorial branches. Read the current withdrawal-filtered archive including feed and publication overlays. Treat malformed hold configuration and unavailable dependencies as unavailable. Preserve scoped holds, review expiry and archived aliases. Use `normal` and `matches` against route, individual ordered stop titles, localized city names, `original`, `title` and locale. Match after eligibility, preserve recipe order and apply the limit last. An empty `q` lists eligible editions for only the requested language. Keep the independent guide, article and Place behavior intact.
- [ ] Project the eight fields in the assertion, using `starter:<key>:<locale>`, `language: authoredLanguage(locale)`, `new URL(plan.href, CONSOLIDATED_ORIGIN).href`, `plan.article.url` and `plan.stops.map(stop => stop.title).join(' → ')`. The Hong Kong edition uses `zh-HK` for identity, account path and query, and `zh-hk` for authored language and source path. Generate Studio navigation links from the validated recipe only. Preserve `publicUrl` and its existing restrictions on public content links.
- [ ] Extend the shared kind list and MCP descriptions. `tools/list` must return exactly `kinnso_search_guides`, `kinnso_search_articles`, `kinnso_search_places`, `kinnso_search_starters` in that order with `readOnlyHint: true`. Reuse `parseCatalogArgs`, `parseCatalogUrl`, the existing output schema and `source_unavailable` envelope. Keep `/mcp/inbox` and proposal delivery independent.
- [ ] In `toolEvents`, emit the single existing `mcp_search` or `api_search` event with `surface: 'starters'`, locale, classified source, `content: ''` and `ok`, `empty` or `unavailable`. Return before result-key extraction for starters and guides. Run the real observer exclusion for `X-Kinnso-QA: 1`. Test that a result containing an article URL still yields exactly one row and that disabled metrics, invalid arguments and QA requests contribute zero rows. Keep the writer payload free of search text and item identity.
- [ ] Rerun the focused command and `node --experimental-strip-types --test tests/agent-archive.test.mjs tests/editorial-sync.test.mjs tests/agent-inbox.test.mjs tests/discovery-privacy.test.mjs tests/discovery-report.test.mjs`. Require matching results in all seven locales, both source headlines independently, normalized `ＫＬＣＣ`, stop-only `ペトロナスツインタワー` and city-only `奈良市` queries, the two Chinese editions, empty and missing locale inventory, holds, stale sources, mixed cities and inactive stops. Verify default `zh-HK`, default limit `5`, limits `1` and `10`, rejection of `0`, `11`, duplicate/extra arguments, unsafe characters, 121 code points, invalid locale and malformed escapes. Preserve JSON 400/414, MCP invalid-argument and 503/error semantics.
- [ ] Commit `Expose validated read-only starter search through MCP and JSON`.

### B3. Teach the two portable skills to offer a human handoff

**Files** — Modify `public/skills/kinnso-trip/SKILL.md`, `public/skills/kinnso-guide/SKILL.md` and `tests/agent-mcp.test.mjs`.

**Interfaces** — Consume B2's returned `title`, `summary`, `attribution`, `sourceUrl` and `url`. Keep the existing draft import schema and inbox consent flow.

- [ ] Extend `portable skills declare an instruction version` and the existing draft example test for both skills.

```js
assert.match(frontmatter, /^  version: "1\.2\.0"$/m)
assert.ok(text.includes('kinnso_search_starters'))
assert.ok(text.includes('/api/agent-catalog?kind=starters&locale=ja&q=KLCC&limit=5'))
assert.ok(text.includes('sourceUrl') && text.includes('Kinnso') && text.includes('Studio'))
assert.deepEqual(parseAgentDraft(example), example)
```

- [ ] Run `node --experimental-strip-types --test tests/agent-mcp.test.mjs`. Expect both skills to have the earlier version.
- [ ] Set both metadata versions to `"1.2.0"`. Show a language-and-destination search with `kinnso_search_starters({q: "KLCC", locale: "ja", limit: 5})` and its JSON equivalent. Ask the agent to present the route and ordered stops with Kinnso attribution and the original article. Offer `url` for the person to sign in and review. Explain that creation, save, submission, publication and booking require separate human action. Keep Studio links with queries out of imported `sourceUrl` fields. Preserve the Taipei example, original-reference rules and existing opt-in inbox instructions.
- [ ] Rerun the focused tests and `node --experimental-strip-types --test tests/agent-inbox.test.mjs tests/agent-starters.test.mjs`. Verify both public skill files in the built source package. Commit `Document read-only starter discovery and human review in both portable skills`.

### B4. Verify the hosted boundary and release only after approval

**Evidence** — Write `stage-b-release.md` and `agent-checks.md` in the same private directory as A5. Record the approved migration revision and tested recovery revision.

- [ ] Run the common checks on the final Stage B revision. Rehearse rollback on disposable data by reading starter aggregates with the B1 application revision while only the original three tools are exposed. Confirm the Operations report renders bilingual rows after removal of the fourth tool.
- [ ] With separate hosted SQL approval, verify the exact target and current function, apply only the reviewed replacement and compare function definition and grants. Hold the public release until the allowlist is verified. Keep positive counter writes on the disposable target.
- [ ] With Stage B release approval, stage the verified B1 revision without domain assignment and record its deployment and source SHA as the recovery target. Use the common release procedure for the full Stage B revision. Compare both transports on the candidate and after promotion with `X-Kinnso-QA: 1`. Use `ja/奈良市`, `ja/KLCC`, `zh-HK/西九`, `zh-tw/上野`, `en/Siam` and a valid no-match. Inspect the four tool definitions and both served skills. Use disposable fixtures to repeat the withdrawal, inactive-stop and unavailable-source checks against the candidate build. Verify the absolute handoff opens a human review or sign-in screen and produces zero automatic guide mutations. Record only public fixed-case outcomes and discrepancies privately. Use ordinary aggregate counts as directional usage evidence. Ranking, AI citations and conversion need independent evidence.
- [ ] On a release failure, restore the verified B1-compatible application revision with the original catalogue and skills. Preserve the additive function and existing counters. Require separate review before further database action. Repeat transport, report, crawl and closed-boundary checks.

## Common checks for each stage

- [ ] From `apps/journeys`, run the following on a clean reviewed revision. Require green tests, a reproducible source archive, successful production build and type check. Run the connected integration and browser commands from A4 with the guarded disposable target. Confirm evidence refers to the tested SHA and includes both starter cases.

```powershell
npm test
npm run build
npm run typecheck
python -m unittest discover -s tests -p source_package_test.py
node --experimental-strip-types --test tests/discovery-index.test.mjs tests/sitemap-discovery.test.mjs tests/seo-migration.test.mjs tests/localized-discovery.test.mjs
```

- [ ] From **root**, run `node --test scripts/journeys-workflow-test.mjs scripts/supabase-registry-workflow-test.mjs`, `git diff --check origin/main...HEAD` and `git diff --name-only origin/main...HEAD`. Check tracked files against stage scope. Require green CI on the final reviewed PR head before an authorized merge. Verify the resulting full `main` SHA.
- [ ] Follow [the existing Journeys staging procedure](2026-12-17-discovery-guide-loop.md#task-6-release-through-the-approved-staging-flow-and-verify-production-boundaries). Capture the current deployment for rollback and save a private pre-release crawl baseline. Mark owned HTTP probes with `X-Kinnso-QA: 1`. Stage the exact merged revision with automatic domain assignment disabled. Require `READY` and a clean `SOURCE_METADATA.json` with the merged SHA. Verify isolated preview access restrictions and stage-specific UI/API assertions. Confirm public-host SEO output with the production-host test harness, since preview hosts intentionally restrict indexing.
- [ ] Before and after the authorized Journeys promotion compare sorted sitemap membership, uniqueness and count (`415`), `/robots.txt`, canonical and language alternate sets and indexing directives against the saved live baseline, including affected article and non-indexable filtered URLs. The fixture count alone cannot establish live equality. Verify the final 200 responses at `https://www.kinnso.ai/zh-tw` and `https://remix-kinnso-web.vercel.app/` after expected redirects. Use the previous verified deployment or B1-compatible rollback target on any boundary regression.
- [ ] From **root** on the exact clean merged checkout, run the following after promotion and again after any rollback using the corresponding checkout. Require all three commands to report `PASS`, the bound source revision to match, signup disabled, pilot closed and v2 consent/flow denied without a cookie.

```powershell
$journeysRevision = git rev-parse HEAD
python scripts/verify-journeys-production.py --base-url https://kinnso-os.vercel.app --expected-sha $journeysRevision --source-root apps/journeys
python scripts/verify-pilot-interest-production.py --state disabled
python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state closed
```

- [ ] Record the decision, acceptance results, coverage gaps and rollback reference privately. Use internal findings and discovery evidence to decide later whether Japanese Studio localization or city sections merit a separate design.
