# Starter discovery and agent handoff design

**Status:** proposed for owner approval  
**Date:** 2026-12-18  
**Baseline:** merged production revision `b457cc2ad0dbb7b7161dd171467798a5d0261ee1`  
**Selected approach:** Approach 1, human starter discovery first, then read-only agent starter retrieval

## 1. Intent

Make reviewed starter routes easy to find for Japanese creators on Journeys, and prepare the same approved routes for personal AI agents.

The discovery wave is still running. Its 28-day decision is scheduled for 2027-01-14 at 09:00 Asia/Hong_Kong. This design changes no review-wave target during that window. Production promotion of Stage A will wait for the wave decision.

Today `starters.json` contains nine approved recipes. The starter layer validates each recipe against its exact active archive edition, original Kinnso.ai canonical URL, ordered active same-city Places, source withdrawal state and locale. The existing `renderArticleRoutes` surface renders starter cards only for `en`, `zh-HK` and `zh-tw`; it returns before calling `publicStarters` for `ja`. Japanese visitors therefore see a generic Place prompt, and Japanese starter routes are reachable only through direct Studio links.

The logged-in Studio home also has no starter shelf. Creators who open Studio directly must arrive from an article or Place page, or know the starter query parameters. The account workspace currently serves English and Hong Kong Chinese. Japanese starter links open the English Studio with `lang=ja`, and existing Japanese Place pages already explain that the editor opens in English.

Public agent search over `POST /mcp` and `GET /api/agent-catalog` supports guides, articles and places. It has no read-only starter kind, so a personal agent cannot discover an approved route and hand a prefilled Studio link to its user.

## 2. Goals

1. Show reviewed Japanese starter cards on the Japanese pages that already use the starter-card renderer.
2. Make all currently valid starter routes visible in the logged-in Studio, with Japanese routes easy to spot.
3. Preserve the existing Studio starter handoff, source attribution, withdrawal behavior, ordered stops and private-draft rules.
4. After human discovery ships, expose valid starters through both existing public agent transports as read-only data with a prefilled Studio handoff URL.
5. Keep the public crawl boundary unchanged, keep the starter-only fallback, and add no automatic guide creation or publication.
6. Measure only through existing approved sources and owned-browser checks. Add no prompts, search terms, IP addresses, user IDs or visitor IDs.

## 3. Non-goals

- No full Japanese localization of the Studio editor or account workspace. That remains a separate later decision after internal dogfooding and discovery evidence.
- No new indexable public page, sitemap entry, robots rule, canonical change, hreflang change or publisher cutover.
- No new starter recipe, seed guide, creator profile, named editorial identity or automatic publication.
- No change to voluntary signup, the closed production traveller pilot, v2 tracking, booking scope, payments, paid scans, scheduled-job ownership or legacy sites.
- No new tracking event, raw prompt storage, search-term storage, visitor identifier or personal-data field.
- No public API for creating drafts, publishing guides, changing a saved trip or booking. Agents may receive read-only starter data and a link to the human Studio flow.
- No change to Kinnso.ai, Remix or their canonical article URLs.

## 4. Approaches considered

### Approach 1: Human discovery first, agent starter retrieval second

Extend the existing starter-card renderer for Japanese and add a private Studio shelf. Then add `starters` as a read-only kind to the existing public agent transports. This builds on the current starter resolver and validation, fixes the immediate human discoverability gap, and gives agents a safe handoff to the same reviewed routes.

The work is delivered in two ordered stages. Stage A stays inside existing routes and needs no database migration. Stage B changes the public read-only catalogue contract and the existing aggregate discovery counter allowlist for a new search surface, so it has a separate rollout gate.

### Alternative: Agent-first starter catalogue

Add starter retrieval to MCP and the JSON catalogue first. Personal agents could recommend routes immediately, while human Japanese visitors would still depend on direct links. This leaves the visible discoverability problem in place and delays the simplest useful fix. It remains a later extension path, but it is not the first release.

### Alternative: Full Japanese Studio onboarding

Localize the creator workspace and starter handoff end to end in Japanese, including account, validation and publishing states. This gives Japanese creators the strongest experience. The Studio contains many localized interaction states, and adding a third account language is a much larger translation, accessibility and regression project. Starting there would delay visible starter discovery before evidence shows which Studio steps actually block Japanese creators.

### Selection

Approach 1 is selected. Build the small existing-surface discovery release first. Add read-only agent retrieval after it is stable. Revisit full Japanese Studio localization after internal dogfooding and the next discovery evidence show a concrete need.

## 5. Stage A: Human starter discovery

### 5.1 Japanese starter cards on existing public pages

Extend the existing starter-card labels in `apps/journeys/app/[locale]/places/ArticleRoutes.tsx` to include Japanese. Replace the hard-coded three-locale guard with the supported-label lookup so the existing callers remain the single source of placement.

Proposed Japanese copy:

- Heading: `記事から旅のルートを組み立てる`
- Action: `非公開ガイドを作成`
- Note: `Kinnso アカウントが必要です。編集画面は英語で開きます。スポット名とルートは日本語のまま引き継がれます。`

The existing callers stay unchanged:

- Native article suggestions render a starter card when the locale has a matching reviewed recipe.
- Place detail pages render the starter card for a recipe containing that Place.
- Filtered Readings results render matching starter cards on the first results page.
- City pages, the public homepage and default unfiltered Readings do not gain a new starter-card section in this release.

Each card continues to show the localized route title, ordered active Place links, the original Kinnso.ai article link and the existing direct Studio handoff. Japanese cards link through `starterLink`, which opens the English account workspace with `starter=<key>&lang=ja`; the Japanese route title and stop names remain intact. The user still signs in and reviews the prefilled private draft inside Studio. No draft, guide or publication is created by opening the link.

The starter card must not add a section when the source article is held or withdrawn, its locale does not match, the source identity is not the exact original canonical URL, or any required ordered Place is inactive or outside the source's city associations. Reuse `publicStarters` rather than duplicating validation. If one stop is unavailable, the whole recipe disappears.

Every starter route must also resolve all ordered stops to one shared city ID. The current nine recipes already satisfy that rule. Stage A will move the common checks into one validated starter projection used by cards, the Studio shelf and the later catalogue, and will reject a stop set spanning multiple cities. Multi-city itineraries require a separate design.

### 5.2 Logged-in Studio starter shelf

Add a server-rendered starter shelf to the authenticated Studio overview and Guides list for creators whose account is ready to author guides. The shelf is not rendered during account onboarding or in the editor, and it is never rendered to signed-out visitors.

The shelf reads the approved starter inventory on the server using the same validation as `publicStarters`. It passes only display-ready cards to the Studio UI. If the source archive or active Place inventory is unavailable, the shelf is omitted; it must not show a stopped or partially validated recipe.

Cards are grouped by starter content language in this order: Japanese, English, Traditional Chinese. Within each group, the current `starters.json` order is preserved. Each card shows:

- a language label (`日本語`, `English`, `繁體中文（香港）` or `繁體中文（台灣）` as applicable);
- the localized route title;
- the ordered localized stop names;
- a source-article link;
- the existing `Use this route` action with the public account language path and `starter=<key>&lang=<content locale>` query.

The Studio interface keeps its current English and Hong Kong Chinese labels. The route titles and stop names remain in the starter content language. The section note states that the editor may open in English or Hong Kong Chinese and that the route and stop names stay in their original language.

Proposed Studio shelf copy:

- Heading: `Reviewed starter routes` / `已核對的起步路線`
- Note: `Choose a reviewed route to open a private Studio draft. Route titles and stop names stay in their original language. Studio currently opens in English and Hong Kong Chinese.` / `選擇已核對的路線以開啟私人 Studio 草稿。路線及景點名稱保留原文。Studio 目前以英文及香港中文提供。`
- Action: `Use this route` / `使用這條路線`

This first shelf has no search or filter control. The current inventory is nine routes and language grouping makes the two Japanese routes visible without adding state that must later be redesigned.

### 5.3 Implementation boundaries for Stage A

- No new public route, public API, database table or migration.
- No public sitemap, robots, canonical or hreflang change.
- No new tracking event. The shelf is evaluated through automated accessible rendering tests, internal dogfooding and existing aggregate sources; it does not claim conversion results.
- Existing six recipes and their order remain unchanged. No guide or creator identity is created.
- Stage A production promotion waits until the discovery-wave 28-day decision is recorded. Development and isolated tests can proceed once the implementation plan is approved.

## 6. Stage B: Read-only agent starter retrieval

Stage B starts only after Stage A is accepted in production and has its own release approval.

### 6.1 Catalogue contract

Add `starters` as a fourth kind to the existing public catalogue and add a `kinnso_search_starters` MCP tool. Both transports use one shared search implementation.

- JSON: `GET /api/agent-catalog?kind=starters&locale=<locale>&q=<query>&limit=<1-10>`
- MCP: `kinnso_search_starters({q, locale, limit})`

The request defaults stay the same as the existing catalogue: default locale `zh-HK`, default limit `5`, limit `1–10`, query length and unsafe-character validation unchanged. A search matches the normalized query against the localized route title, ordered stop names, city names, both the original Kinnso.ai source headline (`original`) and reviewed display title (`title`) when those differ, and the locale code. Empty `q` returns valid starters for the requested locale up to the limit.

The catalogue returns the existing item shape so no new public transport format is introduced:

- `id`: `starter:<key>:<locale>`, where the combination matches the approved starter identity;
- `title`: the localized route title;
- `city`: the localized city of the ordered stops;
- `url`: absolute Studio handoff URL on `https://kinnso-os.vercel.app`, using the account-language path and `starter=<key>&lang=<content locale>`;
- `sourceUrl`: the exact original Kinnso.ai article URL;
- `language`: the authored starter language;
- `summary`: ordered localized stop names joined with ` → `;
- `attribution`: `Kinnso`.

The handoff URL is a navigation link for a human. It does not register a draft or grant access. The signed-in user still reviews the prefilled starter inside Studio before saving or publishing.

If the archive or active Place inventory cannot be read, starter search returns the existing `unavailable` status and the JSON route returns 503. A valid empty match returns `ready` with an empty item list. Unsupported or invalid input returns the existing 400 error shape.

Starter visibility follows the same rules as Stage A: exact current original source, correct locale, not held or withdrawn, all ordered Places active and belonging to the source city. Withdrawn, missing or mismatched material disappears from both transports.

### 6.2 Personal-agent skill updates

Update the two existing portable skills, `kinnso-trip` and `kinnso-guide`, to document `kinnso_search_starters` and the JSON equivalent. Bump their metadata versions from `1.1.0` to `1.2.0` because the commands and workflow guidance change.

Guidance must tell an agent to:

- search starters read-only for the user's language and destination;
- show the returned route, ordered stops, Kinnso attribution and original source;
- offer the Studio handoff URL when the user wants to start a private draft;
- never claim to create, save, submit or publish a guide or trip from the read-only tool.

Existing draft-import guidance remains. The inbox tools and private proposal delivery model remain unchanged.

### 6.3 Existing aggregate metrics

Starter search uses the existing `mcp_search` and `api_search` aggregate events with surface `starters`. This supports visibility into whether agents are trying to discover starter routes without collecting prompts or raw search terms.

- Add `starters` to the existing discovery-metrics surface union.
- Record one aggregate search event per valid search with its locale and outcome.
- Do not emit `mcp_result` or `api_result` rows for starters. Starter identities are not added to the existing article/Place exposure key allowlist.
- Extend the existing `record_discovery_metrics` SQL function allowlist with the surface value `starters` through a small additive migration. No new table, column, event name or personal field is introduced.
- Keep `X-Kinnso-QA: 1` exclusion and existing retention/aggregation behavior.

The Stage B rollout requires separate approval for that hosted function update. If that approval is not given, Stage B remains held. It must not silently omit counters for starter searches while leaving them enabled on instrumented transports.

### 6.4 Implementation boundaries for Stage B

- No new public URL class, sitemap entry, robots rule, canonical or hreflang change.
- No public write tool, sign-in bypass, automatic draft creation or publication.
- No curated-reference workaround or pilot-hold change.
- The JSON and MCP transports must return identical results for the same valid input.
- Existing guide, article and Place catalogue behavior remains unchanged, including the rule that guide searches do not produce result-reference rows.

## 7. Release gates and order

1. **Design approval:** owner approves this document after the builder review is resolved.
2. **Plan:** write the implementation plan using the repository planning workflow.
3. **Stage A development:** implement and review Japanese starter cards and the Studio shelf on an isolated branch. Production promotion waits for the discovery-wave 28-day decision.
4. **Stage A release:** after the recorded wave decision, green tests, isolated staging checks, and separate release approval, promote only Journeys when the decision is `CONTINUE`, `ITERATE` with the named gap assessed as unrelated to starter-card and shelf behavior, or `INCONCLUSIVE`. A `STOP_REVERT` decision or any unresolved indexing, retrieval, safety or withdrawal defect blocks promotion until rollback or remediation and fresh review. Verify all nine recipes, locale isolation, withdrawal/inactive Place suppression, Studio shelf access, 415 sitemap paths, robots/canonical/hreflang equality, and unchanged boundaries.
5. **Stage B approval and migration:** after Stage A is verified, review the read-only agent contract, skills and additive metrics-surface update. Apply the hosted function update only with explicit approval.
6. **Stage B release:** ship the new MCP/JSON kind and skills after green tests and staged verification. Verify both transports, locale/attribution, withdrawal/inactive Place exclusions, empty/unavailable behavior, no write tools, and unchanged boundaries.
7. **Later decision:** review internal staff dogfooding and discovery evidence before considering full Japanese Studio localization or city-page starter sections.

## 8. Measurement and acceptance

### Stage A

- Owned browser and unit tests prove Japanese starter cards appear on existing Japanese native-article suggestions, matching Place pages and filtered Readings results, with localized labels and correct Studio handoff query parameters.
- Locale isolation tests prove Japanese cards do not appear on unrelated locales and Japanese does not fall back to English content.
- Withdrawal, held source, changed canonical, inactive Place, mismatched city and missing stop tests remove the whole card.
- Studio shelf tests prove only authenticated ready-creator accounts receive it, Japanese routes are grouped first, all nine current recipes render when valid, and signed-out or onboarding views never see it.
- Internal staff dogfooding records whether a Japanese creator can find and open a starter from a public page and from Studio without a direct URL. Findings are recorded privately. Missing quantitative metrics are `UNAVAILABLE`; conversion, retention and cross-session attribution remain `NOT_MEASURED_V2_OFF`.
- Production checks confirm the 415 sitemap paths, robots, canonical/hreflang output, signup-disabled, pilot-closed and v2-off boundaries remain unchanged.

### Stage B

- Both transports return identical items for the same valid request.
- Tests cover route/stop/city/source-title search, defaults, limits, invalid parameters, locale isolation, empty results, unavailable inventory, withdrawal and inactive Place exclusion.
- Both skills validate and declare version `1.2.0`; the public catalogue exposes exactly the existing tools plus `kinnso_search_starters`, with read-only annotations.
- Only the new aggregate search surface row is recorded for starter searches; no starter result-row keys, prompts or raw terms are stored.
- Live fixed-query verification uses `X-Kinnso-QA: 1` and records public retrieval evidence privately. Search/agent counts are directional and do not claim ranking, citations, traveller use or conversions.
- Production checks confirm the 415 sitemap paths, robots, canonical/hreflang output and dormant/closed boundaries remain unchanged.

## 9. Risks and mitigations

- **Wave contamination:** Stage A changes Japanese starter-card rendering on some existing pages. Production promotion waits for the wave's 28-day decision; no wave targets or controls are changed during measurement.
- **English editor surprise:** Japanese cards and shelf copy explicitly state that Studio currently opens in English. Full localization is deferred until evidence supports it.
- **Stale or withdrawn starter:** Both stages call the existing live validation and omit the whole card on any invalid source or Place. No cached static copy of starter eligibility is introduced.
- **Agent over-claiming:** The starter tool is read-only and returns only validated records and a handoff link. Skills state that signing in, saving and publishing are separate human actions.
- **Measurement ambiguity:** Adding `starters` to the existing aggregate search allowlist is an additive schema change. It stays behind a separate Stage B approval and adds no raw terms or per-user data.
- **Scope growth:** City-page sections, starter search/filter controls and full Studio Japanese localization are deferred. Current inventory size and user value do not justify them yet.

## 10. Definition of done for this design

- Japanese starter cards are discoverable in existing eligible Japanese surfaces, with clear editor-language expectations and unchanged crawl/indexing behavior.
- The logged-in Studio shows a validated starter shelf with Japanese routes immediately visible.
- Personal agents can query approved starter routes through both existing read-only transports and receive localized, attributed routes with a prefilled Studio link.
- Source withdrawal, inactive Places, locale mismatch and unavailable inventory fail closed.
- No automatic creation or publication, new tracking source, signup change, pilot activation, v2 event, legacy-site change, sitemap change or SEO migration is included.
- Each stage has its own approval gate, test evidence and rollback path.
