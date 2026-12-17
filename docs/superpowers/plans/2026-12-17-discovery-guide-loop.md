# Discovery-to-Guide Compounding Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run one evidence-led 28-day discovery wave that improves source-backed answers on existing eligible Journeys pages, ships reviewed guide starter recipes under the owner's starter-only fallback, records published-guide supply gaps, verifies public agent retrieval, and produces a search-and-agent discovery decision without enabling signup, the pilot, or v2 tracking.

**Architecture:** Keep existing discovery routes, content modules, starter recipes, public MCP/JSON catalogue, editorial tools, and reporting sources. Select up to three clusters in a private evidence brief, copy only owner-approved localized content into existing public data structures, test the unchanged discovery boundary, verify the public agent surfaces, and measure only through existing Search Console and Operations discovery reporting.

**Tech Stack:** Next.js 16.3.8, TypeScript, Node 24 test runner, JSON editorial and Places data, public MCP/JSON catalogue, existing Vercel production staging flow, existing Search Console and Operations discovery reports.

**Spec:** [Discovery-to-guide compounding loop design](../specs/2026-12-17-discovery-guide-loop-design.md)

## Global Constraints

- Keep `KINNSO_JOURNEY_FLOW_ENABLED` absent or false, `KINNSO_TRIP_INTENT_PUBLIC_ENABLED` absent or false, and `pilotInterest` absent. No pilot run, invitation, or production signup enablement.
- Keep the current discovery crawl boundary: 415 public sitemap URLs, existing canonical and hreflang output, matching robots allowlist, exact query/descendant blocking, and closed preview hosts.
- Keep Kinnso.ai, Remix, and the original Kinnso.ai canonical URLs live. Keep the SEO migration and publisher cutover on hold.
- No new indexable route class, sitemap change, robots change, canonical change, or hosted migration. If a cluster needs one, stop and request separate SEO and indexing approval.
- Keep booking request-only. Keep payments, paid scans, automatic publishing, and automatic guide creation off.
- Use existing editorial, Places, starter, guide, agent-catalogue, Search Console, and Operations discovery structures. No new database table, public API, tracking event, or third-party script.
- Add no prompt, search-term, referrer, IP address, visitor ID, account ID, or personal-data collection. Use only existing aggregate reports and approved private records.
- Human editorial approval is required for public copy and guide starters. Under the owner fallback, no seed guide is published and no creator or editorial identity is invented.
- Owner-approved cluster values are private during drafting but become exact public content and test values only after approval. Do not paste Search Console exports, private credentials, or raw performance data into Git, source archives, or chat.
- Conversion, retention, and cross-session attribution are `NOT_MEASURED_V2_OFF`. Missing metrics are `UNAVAILABLE`; they are never zero or a success claim.

## Review Focus

- An approved cluster targets a non-eligible route, wrong locale, or city with too few active Places, or a copied answer appears outside its localized eligible page.
- An answer or starter cites a withdrawn, wrong-locale, non-canonical, or inactive source/Place, or a source URL is not the exact original Kinnso.ai article.
- A starter recipe changes Place order, loses a source withdrawal, or appears when a source or Place is hidden or mismatched.
- The public agent catalogue returns an article, guide, or Place in the wrong locale, omits the approved source, or returns withdrawn material after release.
- The release changes the 415-URL sitemap, robots, canonical/hreflang behavior, enables tracking, or claims conversion/AI citation results from request counts.

Each focused test below names the owning task and asserts its expected behavior.

---

### Task 1: Capture the private baseline and owner-approved opportunity brief

**Files:**
- Create privately, never committed: `C:/Users/laich/Documents/KinnsoOS/.local-private/journeys-seo-20261214/discovery-wave-20261217/baseline.md`
- Create privately, never committed: `.../discovery-wave-20261217/opportunity-brief.md`
- Create privately, never committed: `.../discovery-wave-20261217/approved-wave.json`
- Create privately, never committed: `.../discovery-wave-20261217/sitemap-before.txt`
- Create privately, never committed: `.../discovery-wave-20261217/robots-before.txt`

**Interfaces:**
- Consumes: existing connected Search Console access, the private Operations discovery report, `https://kinnso-os.vercel.app/sitemap.xml`, `https://kinnso-os.vercel.app/robots.txt`, current `readArchive`, `world-data.json`, `planning-notes-data`, `starters.json`, existing public guides, and the public agent catalogue.
- Produces: owner-approved private `approved-wave.json` for Tasks 3–7. Its fields are exact inputs to later tasks and tests.

Use this exact `approved-wave.json` shape. One to three cluster objects are required. All angle-bracket values are private brief placeholders until owner approval.

```json
{
  "waveId": "discovery-20261217-1",
  "approvedAt": "<ISO timestamp>",
  "ownerApproval": "<private approval reference>",
  "baseline": {
    "searchConsoleStart": "<YYYY-MM-DD>",
    "searchConsoleEnd": "<YYYY-MM-DD>",
    "sitemapPaths": "<private folder>/sitemap-before.txt",
    "robots": "<private folder>/robots-before.txt"
  },
  "clusters": [
    {
      "key": "<unique kebab-case cluster key>",
      "title": "<short descriptive title>",
      "cityId": "<Q id>",
      "locale": "<en|zh-HK|zh-tw|zh-cn|ja|ko|th>",
      "targetRoute": "<existing eligible city or readings route>",
      "answer": {
        "slug": "<unique kebab-case answer slug>",
        "question": "<approved localized question>",
        "answer": "<approved localized answer>",
        "sources": [
          {"label": "<approved localized source label>", "url": "<https source URL>"}
        ]
      },
      "places": ["<active Wikidata place UUID>"],
      "starter": {
        "key": "<unique kebab-case starter key>",
        "sourceArticleId": "<category/slug>",
        "originalTitle": "<approved original or reviewed source title>",
        "title": "<approved localized starter title>",
        "route": "<approved localized route>",
        "placeIds": ["<ordered active same-city place UUIDs>"]
      },
      "guideSupply": {
        "status": "<existing-eligible|missing|stale|ineligible|unavailable>",
        "guideIds": ["<eligible public guide UUIDs or empty list>"],
        "note": "<short evidence-based reason>"
      },
      "agent": {
        "articleQuery": "<fixed query>",
        "guideQuery": "<fixed query>",
        "placeQuery": "<fixed query>",
        "expectedArticleId": "<starter.sourceArticleId>",
        "expectedGuideIds": ["<existing eligible guide UUIDs or empty list>"],
        "expectedPlaceIds": ["<approved place UUIDs>"]
      },
      "controls": [
        {"route": "<existing eligible unchanged route>", "locale": "<locale>", "cityId": "<Q id>"}
      ]
    }
  ]
}
```

- [ ] **Step 1: Capture the public discovery baseline privately**

Run from the repository root in PowerShell, replacing `<private-folder>` with the actual ignored private directory shown above:

```powershell
$private = '<private-folder>'
New-Item -ItemType Directory -Path $private -Force | Out-Null
$sitemap = (Invoke-WebRequest -Uri 'https://kinnso-os.vercel.app/sitemap.xml' -Headers @{'Cache-Control'='no-cache'}).Content
$paths = [regex]::Matches($sitemap, '<loc>([^<]+)</loc>') | ForEach-Object { ([uri]$_.Groups[1].Value).AbsolutePath } | Sort-Object -Unique
if ($paths.Count -ne 415) { throw "Expected 415 public paths, found $($paths.Count)" }
Set-Content -LiteralPath (Join-Path $private 'sitemap-before.txt') -Value $paths -Encoding utf8
$robots = (Invoke-WebRequest -Uri 'https://kinnso-os.vercel.app/robots.txt' -Headers @{'Cache-Control'='no-cache'}).Content
Set-Content -LiteralPath (Join-Path $private 'robots-before.txt') -Value $robots -Encoding utf8
```

Expected: both private baseline files exist; `sitemap-before.txt` has 415 unique paths.

- [ ] **Step 2: Capture the 28-day search and discovery baseline privately**

Use the existing connected Search Console access for the exact Journeys property and the private Operations discovery report for 28 complete days ending the day before the wave. Record only aggregates in `baseline.md`: Web clicks, impressions, CTR, and position for target and comparable control pages; the generative AI scope separately; declared crawler document requests; public MCP/catalogue activity; empty and partial searches by locale and kind; indexed eligible-page coverage; and any unavailable reports. Keep raw exports and private field data in the ignored private folder. Do not create a new tracking mechanism.

Expected: every baseline figure has a date range and source; missing data is explicitly `UNAVAILABLE`.

- [ ] **Step 3: Audit candidate clusters and pre-check their implementation fit**

For each candidate cluster, inspect existing eligible Places/city/readings pages, current PlanningNotes, starter recipes, published guides, archive entries, and public agent search results. Choose at most three clusters where:

- the target route matches `^/(en|zh-HK|zh-tw|zh-cn|ja|ko|th)/(places/cities/q[1-9][0-9]*|readings)$` and already exists in the approved discovery surface;
- all selected Places are active, in one city, and usable by existing Studio/Place selectors;
- the selected starter `sourceArticleId` exists in the target locale archive, uses its original canonical URL, is not a held or reserved pilot slug, and the selected ordered Places belong to that source’s city associations;
- the answer slug is globally unique across all existing and planned PlanningNotes;
- at least one comparable unchanged control route exists, or the brief records why no reliable control is available;
- for `zh-tw`, the answer uses an existing reviewed imported `taiwanNotes` copy with a valid `nativePath`; do not plan a new direct `originalNotes['zh-tw']` row because current rendering intentionally uses reviewed imported copies for zh-tw;
- the existing-guide lookup records `existing-eligible`, `missing`, `stale`, `ineligible`, or `unavailable` honestly.

Do not create a seed guide or named publisher. Record every non-eligible guide status as a published-guide supply gap.

- [ ] **Step 4: Write the opportunity brief and obtain owner approval**

Write `opportunity-brief.md` with candidate rationale, target/control routes and locales, exact source citations and verification dates, ordered Places, starter proposal, guide-supply status, fixed agent queries, and risks. Present the short list to the owner. Do not write `approved-wave.json` or make code/content edits until the owner explicitly approves the selected clusters and copy.

After approval, write `approved-wave.json` with the exact fields above, owner approval reference, and approved timestamp. Ensure 1–3 clusters are present and no private file appears in `git status --short`.

Expected: `approved-wave.json` exists under the ignored private directory; repository working tree is clean.

No repository commit is made for this task by design.

---

### Task 2: Document the discovery-wave reporting loop and private scorecard

**Files:**
- Modify: `docs/operations/discovery-performance.md`
- Create privately, never committed: `.../discovery-wave-20261217/scorecard.md`

**Interfaces:**
- Consumes: the approved `baseline.searchConsoleStart`, `baseline.searchConsoleEnd`, and cluster list from `approved-wave.json`.
- Produces: the documented reporting contract and private scorecard template used by Tasks 6 and 7.

- [ ] **Step 1: Add the wave reporting section to `docs/operations/discovery-performance.md`**

Add a `## Discovery wave reporting` section that states:

- one wave runs at a time with at most three approved clusters and a 28-complete-day baseline before the first content change;
- target pages are compared with comparable unchanged controls over equal windows and matched weekdays, with reporting lag and low volume called out;
- Search Console Web totals and the generative AI scope are reported separately and never added together;
- existing Operations discovery counters report crawler requests, MCP/catalogue activity, empty or partial searches by locale and kind, and returned references; no prompt, search term, or new counter is collected;
- guide/answer/source status and any published-guide supply gap are reported separately from aggregate traffic;
- conversion, retention, and cross-session attribution are `NOT_MEASURED_V2_OFF`;
- a missing metric is `UNAVAILABLE`; do not claim a ranking, citation, traveller use, or causal effect from a request count;
- private briefs, raw Search Console exports, weekly readouts, and decisions stay in ignored private storage and outside Git, source archives, and public chat payloads;
- final decision labels are `CONTINUE`, `ITERATE`, `STOP_REVERT`, and `INCONCLUSIVE`, with the conditions from the approved design.

Link to `../superpowers/specs/2026-12-17-discovery-guide-loop-design.md` in the section.

- [ ] **Step 2: Create the private scorecard template**

Create `scorecard.md` with a baseline column and Week 1, Week 2 (14-day checkpoint), Week 3, and Week 4 (28-day decision) columns. Include rows for target and control pages per cluster, Search Console Web totals, generative AI scope, indexing/canonical checks, crawler requests, agent/catalogue activity, empty/partial searches, fixed agent queries, guide-supply gaps, and boundary status. Leave future values empty or `UNAVAILABLE`; never estimate them.

- [ ] **Step 3: Verify no private data entered Git and commit the documentation**

Run:

```powershell
git diff --check
git status --short
```

Expected: only `docs/operations/discovery-performance.md` is modified in Git; the scorecard and approved brief remain outside Git.

```powershell
git add -- docs/operations/discovery-performance.md
git commit -m "document discovery wave reporting"
```

---

### Task 3: Add approved source-backed planning answers

**Files:**
- Modify: `apps/journeys/lib/places/planning-notes-data.ts`
- Modify: `apps/journeys/tests/world-ui.test.mjs`

**Interfaces:**
- Consumes: `approved-wave.json.clusters[].answer`, `.cityId`, `.locale`, `.targetRoute`, and `.key`.
- Produces: approved source-backed answers rendered through the existing `PlanningNotes` eligibility and citation contract. No new route, sitemap entry, schema, or tracking event is produced.

- [ ] **Step 1: Add a failing wave-specific planning-answer test using the exact approved values**

In `apps/journeys/tests/world-ui.test.mjs`, add a test beside `original travel answers appear in the matching eligible city and archive with matching citations`. Copy the existing page-loading and rendering pattern, then fill the `wave` rows with the exact approved values from `approved-wave.json`:

```js
test('approved discovery wave answers render with approved locale, eligibility and citations', async () => {
  const city = await load('cities/[city]/page.tsx');
  const archive = await load('../readings/page.tsx');
  const wave = [
    // Replace every row with exact values from approved-wave.json:
    // ['<locale>', '<cityId>', '<approved question>', ['<approved source URL>']],
  ];
  for (const [locale, id, question, sources] of wave) {
    const cityId = id.toLowerCase();
    const rows = readings(locale).map(row => ({...row, cityIds: [id]}));
    const places = paris.map(p => ({...p, cityId: id}));
    const options = {activeWorldDirectory: async () => places,
      readings: [...rows, ...readings('ko').map(row => ({...row, cityIds: [id]}))]};
    for (const page of [city(options), archive(options)]) {
      const markup = await html(page, locale, {}, cityId);
      const section = markup.match(/<section[^>]*data-testid="planning-notes"[^>]*>[\s\S]*?<\/section>/)?.[0];
      assert.ok(section?.includes(question), cityId);
      const anchors = [...section.matchAll(/<a href="([^"]+)" rel="external noreferrer">([^<]+)<\/a>/g)]
        .map(([, url, name]) => ({'@type': 'WebPage', name, url}));
      assert.deepEqual(anchors, schema(markup).citation);
      for (const url of sources) assert.ok(anchors.some(source => source.url === url));
      assert.doesNotMatch(await html(page, locale, {extra: '1'}, cityId), /planning-notes/);
    }
    assert.doesNotMatch(await html(city(options), locale === 'ko' ? 'en' : 'ko', {}, cityId), /planning-notes/);
  }
});
```

Keep the existing citation assertion pattern so visible source anchors equal JSON-LD `citation` entries, and assert `relatedLink` is not invented. For a `zh-tw` cluster, use its existing reviewed `taiwanNotes` copy and the imported-reading fixture from the preceding test, with the exact approved `destinations/<slug>` reading; do not add a new `originalNotes['zh-tw']` entry.

Run:

```powershell
node --experimental-strip-types --test --test-name-pattern="approved discovery wave" tests/world-ui.test.mjs
```

Expected: FAIL because the approved question is not yet rendered.

- [ ] **Step 2: Add the exact approved answers to `planning-notes-data.ts`**

For non-`zh-tw` locales, add or update the approved `answer` in `originalNotes[locale]` with the exact approved `slug`, `question`, `answer`, and `sources` values. Preserve existing entries and ordering. For `zh-tw`, use the existing reviewed imported `taiwanNotes` entry specified by the brief and do not fabricate an imported reading or source.

Do not add notes for a city that is not eligible, and do not change `PlanningNotes.tsx`, a public route, or a route's metadata. The existing `planningNotes`/`renderPlanningNotes` contract supplies localization, eligibility, citations, and the existing Studio action.

- [ ] **Step 3: Run the focused tests and verify the discovery boundary**

Run from `apps/journeys`:

```powershell
node --experimental-strip-types --test tests/world-ui.test.mjs tests/discovery-index.test.mjs
npx tsc --noEmit --incremental false
```

Expected: the wave test and existing PlanningNotes/discovery tests pass; the discovery inventory remains unchanged; no type errors.

- [ ] **Step 4: Commit**

```powershell
git add -- apps/journeys/lib/places/planning-notes-data.ts apps/journeys/tests/world-ui.test.mjs
git commit -m "add source-backed answers for discovery wave"
```

---

### Task 4: Add approved guide starter recipes and record published-guide supply gaps

**Files:**
- Modify: `apps/journeys/lib/editorial/starters.json`
- Modify: `apps/journeys/tests/editorial-starters.test.mjs`
- Create privately, never committed: `.../discovery-wave-20261217/guide-supply-gaps.md`

**Interfaces:**
- Consumes: `approved-wave.json.clusters[].starter` and `.guideSupply`.
- Produces: reviewed public starter recipes using the existing `starters.json` shape. No guide is created or published under the owner fallback.

- [ ] **Step 1: Update the starter test for the exact approved wave and write the expected count**

In `editorial-starters.test.mjs`, replace the hard-coded uniqueness/work count `6` with the exact approved total `6 + <approved cluster count>`. Add an exact `waveRecipes` array containing the full approved starter objects from `approved-wave.json` and assert every row is present with the exact key, locale, source ID, original title, displayed title, route, and ordered Place IDs.

The existing loop should continue to verify each recipe’s original canonical URL, current source title, route search, Place order, `starterLink`, source withdrawal, and wrong-locale refusal. Extract its loop body into a helper if needed so both the original six and the wave recipes use the same assertions.

Run:

```powershell
node --experimental-strip-types --test --test-name-pattern="curated editions" tests/editorial-starters.test.mjs
```

Expected: FAIL because the approved recipes are not yet in `starters.json`.

- [ ] **Step 2: Add the exact approved recipes to `starters.json`**

For each approved cluster, append one object with the exact approved fields:

```json
{
  "key": "<approved starter.key>",
  "locale": "<approved locale>",
  "id": "<approved starter.sourceArticleId>",
  "original": "<approved starter.originalTitle>",
  "title": "<approved starter.title>",
  "route": "<approved starter.route>",
  "placeIds": ["<approved ordered place UUIDs>"]
}
```

Keep existing recipes unchanged. Do not use a held, withdrawn, wrong-locale, or non-original URL. Do not add a guide row, publish content, or create a creator/profile account.

- [ ] **Step 3: Record the published-guide supply gaps privately**

Create `guide-supply-gaps.md` under the private wave directory. For every cluster whose `guideSupply.status` is `missing`, `stale`, `ineligible`, or `unavailable`, add a row with cluster key, locale, target route, recorded status, existing guide IDs, and note. Add an explicit line: **“Owner fallback active: no seed guide was published for this wave.”** If a cluster has `existing-eligible` guides, list their IDs and mark them as existing guides only. If no gaps exist, state that explicitly.

Expected: the file explains every non-eligible guide status and no private guide data appears in Git.

- [ ] **Step 4: Run the starter and matching regressions**

Run from `apps/journeys`:

```powershell
node --experimental-strip-types --test tests/editorial-starters.test.mjs tests/creator-guide-starter.test.mjs tests/trip-guide-matches.test.mjs
npx tsc --noEmit --incremental false
```

Expected: all starter, creator-guide-starter, and matching-guide tests pass; no type errors.

- [ ] **Step 5: Commit**

```powershell
git add -- apps/journeys/lib/editorial/starters.json apps/journeys/tests/editorial-starters.test.mjs
git commit -m "add reviewed guide starters for discovery wave"
```

---

### Task 5: Pin public agent retrieval for the approved source articles

**Files:**
- Modify: `apps/journeys/tests/editorial-archive.test.mjs`
- Create privately, never committed: `.../discovery-wave-20261217/agent-verification.md`

**Interfaces:**
- Consumes: each approved cluster’s `starter.sourceArticleId`, `locale`, `agent.articleQuery`, and `agent.expectedArticleId`.
- Produces: a public-catalogue regression test for the approved source articles and a private fixed-query verification table for the release check.

- [ ] **Step 1: Add the wave article-retrieval regression test**

Add a test beside the existing exact-slug test in `editorial-archive.test.mjs`:

```js
test('approved discovery wave source articles are retrievable in target locales and obey withdrawals', async () => {
  for (const [locale, id] of [
    // Exact approved clusters: [locale, starter.sourceArticleId], ...
  ]) {
    const slug = id.split('/')[1];
    const expected = 'https://www.kinnso.ai/' + locale.toLowerCase() + '/articles/' + id;
    const args = { locale, q: slug, limit: 5 };
    const result = await searchCatalog('articles', args, withArchive, noNetwork);
    assert.equal(result.items.find(item => item.sourceUrl === expected)?.sourceUrl, expected);
    const hidden = await searchCatalog('articles', args, {
      ...withArchive,
      KINNSO_ARCHIVE_WITHDRAWALS: JSON.stringify([id + ':' + locale.toLowerCase()]),
    }, noNetwork);
    assert.equal(hidden.items.some(item => item.sourceUrl === expected), false);
  }
});
```

Use the exact approved cluster rows. Expected: PASS with the current broad archive search because this phase uses existing retrieval and does not add a curated pilot reference. If it fails, stop and report the retrieval gap rather than adding a curated reference workaround or changing the pilot hold configuration.

- [ ] **Step 2: Create the private agent verification table**

Create `agent-verification.md` with one row per approved cluster and kind (`guides`, `articles`, `places`). Include locale, query from `approved-wave.json.agent`, expected source/IDs, transport (`POST /mcp` and `GET /api/agent-catalog`), status (`PENDING_RELEASE`), locale/attribution result, withdrawal/hidden result, and an evidence reference. Note when `guideSupply` is a gap and therefore no published guide is expected.

- [ ] **Step 3: Run focused public agent tests**

Run from `apps/journeys`:

```powershell
node --experimental-strip-types --test tests/editorial-archive.test.mjs tests/agent-mcp.test.mjs tests/agent-archive.test.mjs tests/editorial-sync.test.mjs
npx tsc --noEmit --incremental false
```

Expected: all public MCP/JSON catalogue, locale, withdrawal, and type checks pass.

- [ ] **Step 4: Commit**

```powershell
git add -- apps/journeys/tests/editorial-archive.test.mjs
git commit -m "verify discovery wave agent retrieval"
```

---

### Task 6: Release through the approved staging flow and verify production boundaries

**Files:**
- No committed product files expected beyond Tasks 2–5.
- Create privately, never committed: `.../discovery-wave-20261217/release-record.md`
- Update privately: `.../discovery-wave-20261217/agent-verification.md`

**Interfaces:**
- Consumes: the approved wave, green branch CI, the approved production release flow, existing production boundary verifiers, and the private baseline files.
- Produces: a verified production deployment of the merged wave and a private release record. No new database migration, signup capability, pilot run, or v2 flag is enabled.

Stop before pushing, merging, or deployment unless the current session has explicit owner approval for that release step.

- [ ] **Step 1: Run the complete pre-release checks**

From `apps/journeys`:

```powershell
npm test
npx tsc --noEmit --incremental false
npm run build
```

From the repository root:

```powershell
node --test scripts/journeys-workflow-test.mjs
git diff --check
git diff --name-only <BASE_SHA>...HEAD
```

Expected: all unit, type, build, and workflow checks pass. The changed-file list contains only the approved PlanningNotes data/test, starter/test, agent-retrieval test, and discovery-performance documentation files. Any unexpected route, sitemap, robots, canonical, migration, or tracking file is a stop.

- [ ] **Step 2: Stage the merged revision with automatic domain assignment disabled**

Build the exact merged revision with Git metadata present and Linux symlink support, or use the approved Vercel Git build. A source-uploaded CLI build without `.git` produces `sourceRevision=UNKNOWN` and must not be promoted. The proven local path in this environment is a clean Linux container checkout of `<MERGED_SHA>` with Node 24, Python available as `python`, and the existing Vercel CLI auth mounted read-only:

```bash
git -C /repo rev-parse HEAD
npx --yes vercel@50.28.0 build --prod --yes --non-interactive
npx --yes vercel@50.28.0 deploy --prebuilt --prod --skip-domain --yes --non-interactive --scope ynwaforevers-projects
```

Verify the staged deployment is `READY`, fetch `/source/kinnsoos-source.zip` through the authenticated Vercel curl helper, and require `SOURCE_METADATA.json.sourceRevision` to equal `<MERGED_SHA>` with `dirty: false`. Check staged health/public/dormant/closed behavior before promotion. Do not promote if the staged source revision, boundary checks, or required owner approval is missing.

- [ ] **Step 3: Promote and run the live boundary verifiers**

After the staged deployment passes and release approval is recorded, promote that exact deployment. Then run:

```powershell
python scripts/verify-journeys-production.py --base-url https://kinnso-os.vercel.app --expected-sha <MERGED_SHA> --source-root apps/journeys
python scripts/verify-pilot-interest-production.py --state disabled
python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state closed
```

Expected: all three commands exit `0` with `PASS`; the deployed source revision equals `<MERGED_SHA>`; interest pages/APIs remain disabled or auth-fenced; the traveller pilot boundary remains closed; v2 consent and journey-flow denials set no cookie.

- [ ] **Step 4: Compare live sitemap and robots with the private baseline**

Run from the repository root, using the actual private folder:

```powershell
$private = '<private-folder>'
$beforePaths = Get-Content (Join-Path $private 'sitemap-before.txt')
$liveXml = (Invoke-WebRequest -Uri 'https://kinnso-os.vercel.app/sitemap.xml' -Headers @{'Cache-Control'='no-cache'}).Content
$afterPaths = [regex]::Matches($liveXml, '<loc>([^<]+)</loc>') | ForEach-Object { ([uri]$_.Groups[1].Value).AbsolutePath } | Sort-Object -Unique
if (Compare-Object $beforePaths $afterPaths) { throw 'Sitemap path membership changed' }
$beforeRobots = (Get-Content -Raw (Join-Path $private 'robots-before.txt')).Trim()
$afterRobots = (Invoke-WebRequest -Uri 'https://kinnso-os.vercel.app/robots.txt' -Headers @{'Cache-Control'='no-cache'}).Content.Trim()
if ($beforeRobots -ne $afterRobots) { throw 'Robots allowlist changed' }
```

Expected: no differences; 415 public paths and the exact robots baseline remain.

- [ ] **Step 5: Complete the fixed agent verification and release record privately**

For each cluster, run the exact `articleQuery`, `guideQuery`, and `placeQuery` from `approved-wave.json` through both `POST /mcp` and `/api/agent-catalog` with the existing `X-Kinnso-QA: 1` monitoring exclusion (or an isolated fixture when the public route cannot exclude it). Confirm locale, source attribution, expected IDs, and absence of held/withdrawn content. For a `gaps` guide status, record the expected empty/missing guide result rather than treating it as a failed publish.

Write `release-record.md` with merged commit SHA, deployment ID/URL, verification outcomes, sitemap/robots equality, boundary flags, agent-verification summary, and any anomaly. Keep raw evidence private. If any live boundary or indexing check fails, stop expansion and use the approved rollback/containment path.

Expected: release record is complete and ignored; repository is clean.

---

### Task 7: Produce the 14-day checkpoint and 28-day discovery decision

**Files:**
- Create privately, never committed: `.../discovery-wave-20261217/week-1.md`
- Create privately, never committed: `.../discovery-wave-20261217/week-2.md`
- Create privately, never committed: `.../discovery-wave-20261217/week-3.md`
- Create privately, never committed: `.../discovery-wave-20261217/week-4.md`
- Create privately, never committed: `.../discovery-wave-20261217/decision.md`

**Interfaces:**
- Consumes: the baseline and scorecard from Tasks 1–2, the release record and agent evidence from Task 6, existing Monday 09:00 Hong Kong-time connected reports, and private Operations discovery data.
- Produces: a recorded 14-day checkpoint and a 28-day `CONTINUE`, `ITERATE`, `STOP_REVERT`, or `INCONCLUSIVE` decision. No code, database, or production configuration changes are made in this task.

- [ ] **Step 1: Complete weekly reports on the existing schedule**

For each of weeks 1–4, use the existing Monday 09:00 Hong Kong-time report and private scorecard. Record target-versus-control Search Console metrics over equal windows, Search Console Web and generative AI scope separately, crawler and agent activity, empty/partial searches, fixed-query agent results, indexing/canonical checks, guide-supply gaps, and boundary status. Mark missing data `UNAVAILABLE` and conversion/retention `NOT_MEASURED_V2_OFF`. Do not add raw exports or new counters.

At the day-14 `week-2.md` checkpoint, record whether every cluster is on track, a named gap needs iteration, or a safety/indexing/retrieval issue requires stopping. Do not start a second wave at day 14.

- [ ] **Step 2: Record the 28-day decision**

In `decision.md`, apply the approved design rules:

- `CONTINUE` or expand: all three clusters preserve correctness and privacy boundaries, each has reviewed answer and starter outcomes or an explicit guide-supply gap, and at least two clusters show directional discovery improvement relative to controls in search, agent retrieval, or both. A new wave still requires a fresh owner-approved brief.
- `ITERATE`: a named cluster has complete content but weak indexing, incomplete retrieval, or mixed signals; fix only that gap and observe another measured window.
- `STOP_REVERT`: a wrong locale, source, canonical, robots, withdrawal leak, unsupported claim, broken guide mapping, or broken agent result appears. Restore the previous reviewed content using existing controls.
- `INCONCLUSIVE`: volume, reporting lag, or missing evidence prevents a reliable comparison. Do not expand on anecdote.

Record the evidence references, owner review, and any next action. Do not claim conversion, retention, revenue, or AI citations from these counters.

- [ ] **Step 3: Verify private cleanup**

Run:

```powershell
git status --short
git ls-files | Select-String 'discovery-wave-20261217'
```

Expected: no private wave file is tracked; `git status` is clean. If a `STOP_REVERT` decision required content rollback, record its review reference and verify the 415 sitemap/robots baseline again.

---

## Plan Self-Review

- Spec coverage: Task 1 covers baseline, evidence selection, source/Place checks, and owner approval. Task 2 covers reporting and no new tracking. Task 3 covers source-backed answers and citations. Task 4 covers reviewed starter recipes and the starter-only guide-supply-gap fallback. Task 5 covers public article retrieval. Task 6 covers staged release, boundary checks, unchanged 415/robots, and agent verification. Task 7 covers weekly, 14-day, and 28-day decisions.
- Step scan: each step names a concrete output, command, or file; private values are exact inputs from `approved-wave.json`; no step relies on guessing cluster IDs or publish identities.
- Type consistency: `approved-wave.json` uses the same `clusters`, `answer`, `starter`, `guideSupply`, `agent`, and `.locale` values across Tasks 1–7; tests use the existing `Note`, `starter`, `searchCatalog`, and agent URL shapes.
- Review Focus coverage: world-ui tests exercise wrong locale/eligibility/citation behavior; editorial-starters tests exercise source/Place/order/withdrawal behavior; editorial-archive and agent tests exercise public retrieval and withdrawal; Task 6 exercises source revision, 415 sitemap, robots, closed pilot, disabled signup, and v2 boundaries.
- Proportion: the plan describes decisions and verification rather than reproducing component implementations; content and tests are copied from the approved private brief only when execution reaches the relevant task.
