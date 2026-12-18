# Agent Starter Handoff Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Return explicit traveller planning and creator Studio links for every reviewed starter, and have the portable skills offer the right human next step.

**Architecture:** Extend the existing read-only Stage B starter result with optional `planUrl` and `studioUrl` strings built from the validated inventory. Keep the old `url` value unchanged. Declare both URI fields in a starter-specific extension of the original output schema and update the tool description and two skill documents to route traveller and creator intent correctly.

**Tech Stack:** Next.js route handlers, MCP JSON-RPC wrapper, TypeScript catalogue projection, Node test runner, Markdown skill metadata.

**Spec:** `docs/superpowers/specs/2026-12-18-agent-starter-handoff-design.md`

## Global Constraints

- Execute only on a branch that contains both approved bases: Stage B draft `3040cefacd213ac5fd910c7017bf48ef44f0881f` and Stage C local integration `17a9da93edd232e4974613abaef23ad13758b137`, plus design `120476ae`. The current docs branch only contains Stage C. Do not change or push draft PR #152 as part of this plan.
- Keep `id`, `title`, `city`, `url`, `sourceUrl`, `language`, `summary`, `attribution`, existing search behavior and existing result order unchanged.
- `planUrl` must come from the shared Stage C `starterTripHref(key, locale)` helper. Do not duplicate query-string construction.
- `studioUrl` must equal the existing creator `url` for starter items. Both values are absolute URLs on the existing consolidated origin.
- Do not add a tool, input field, catalogue kind, write action, cookie, network call, event or result-reference metric.
- Do not change starter recipes, eligibility, inventory order, new starter content, source archives or translations.
- Do not change guides, articles or places results, or their schema behavior.
- Do not change production configuration, signup, pilot state, v2 tracking, sitemap, robots, canonical, hreflang, old sites or SEO migration.
- Update both portable skills to metadata version `1.3.0` and keep their draft JSON examples valid.

## Review Focus

- Existing v1.2.0 clients rely on `url` being the creator Studio link. Expected: `url` remains identical and equals `studioUrl`, with `planUrl` added only to starter items.
- Locale mixing could send a Japanese or Taiwan Chinese recipe to a Chinese planner. Expected: `lang` keeps the recipe locale while the account path prefix is `/zh-HK` only for Hong Kong Chinese recipes and `/en` for en, ja and zh-tw.
- A withdrawn article, held source or inactive Place could leave a stale handoff URL. Expected: the entire starter item disappears, so neither new link is returned.
- Non-starter catalogue results could accidentally gain starter-only properties. Expected: guides, articles and places omit `planUrl` and `studioUrl`, and only the starter tool's advertised output schema permits them as optional item properties. The other three tools retain the original schema.
- A skill or stale agent could still send travellers to creator Studio. Expected: both skills name `planUrl` for personal planning and `studioUrl` for guide creation, say opening either saves nothing, and preserve read-only aggregate-only metrics.

---

### Task 1: Explicit starter handoff URLs and schema

**Files:**
- Modify: `apps/journeys/lib/agent-connect/catalog.ts`
- Modify: `apps/journeys/lib/agent-connect/public-catalog.ts`
- Modify: `apps/journeys/app/mcp/route.ts`
- Modify: `apps/journeys/tests/agent-starters.test.mjs`
- Modify: `apps/journeys/tests/agent-mcp.test.mjs`
- Modify: `apps/journeys/tests/agent-catalog.test.mjs`

**Interfaces:**
- Consumes: `starterTripHref(key, locale)` from `apps/journeys/lib/studio/starter-trip.ts`, supplied by Stage C.
- Produces: `CatalogItem.planUrl?: string`, `CatalogItem.studioUrl?: string`, and starter catalogue items with both fields populated. `starterCatalogOutputSchema.properties.items.items.properties` accepts optional URI strings `planUrl` and `studioUrl` and is advertised only by `kinnso_search_starters`. The other three tools retain `catalogOutputSchema`.

- [ ] **Step 1: Write the failing contract tests**

In `agent-starters.test.mjs`, update the exact Nara item expectation to include:
`planUrl: 'https://kinnso-os.vercel.app/en/workroom/plan?starter=nara-kofukuji-yakushiji-rail&lang=ja'` and
`studioUrl: 'https://kinnso-os.vercel.app/en/studio/guides/new?starter=nara-kofukuji-yakushiji-rail&lang=ja'`, with `url` equal to `studioUrl`.

In the all-locales browse test, for every starter item assert:

```js
const prefix = locale === 'zh-HK' ? 'zh-HK' : 'en';
assert.equal(item.planUrl, site + '/' + prefix + '/workroom/plan?starter=' + r.key + '&lang=' + locale);
assert.equal(item.studioUrl, site + '/' + prefix + '/studio/guides/new?starter=' + r.key + '&lang=' + locale);
assert.equal(item.url, item.studioUrl);
assert.equal(new URL(item.planUrl).protocol, 'https:');
assert.equal(new URL(item.studioUrl).origin, site);
assert.deepEqual([...new URL(item.planUrl).searchParams.keys()], ['starter', 'lang']);
```

In `agent-mcp.test.mjs`, assert that only the starter tool advertises optional `planUrl` and `studioUrl` properties with `type:'string'` and `format:'uri'`. Assert all four item schemas retain `additionalProperties: false` and `required` stays `['id','title','city','url','sourceUrl','language','summary','attribution']`. Assert the other three tools omit both properties. In `agent-catalog.test.mjs`, confirm that actual `searchCatalog` results for guides, articles and places have no own `planUrl` or `studioUrl` properties on any returned item.

In `agent-starters.test.mjs`, strengthen an existing withdrawal or inactive-Place case so the remaining eligible item has its own two valid links and the removed item's id appears nowhere in the serialized MCP or JSON result.

- [ ] **Step 2: Run the focused tests to verify they fail**

Run: `node --experimental-strip-types --test tests/agent-starters.test.mjs tests/agent-mcp.test.mjs tests/agent-catalog.test.mjs`

Expected: FAIL because starter items have no `planUrl` or `studioUrl`, and the starter tool's output schema does not declare them.

- [ ] **Step 3: Implement the additive item fields**

In `catalog.ts`, extend `CatalogItem` with optional `planUrl` and `studioUrl`. Import the shared `starterTripHref` helper from `../studio/starter-trip.ts`. In `searchStarters`, compute the absolute creator URL once from the validated `plan.href`. Compute the planning URL with `new URL(starterTripHref(plan.key, plan.locale), CONSOLIDATED_ORIGIN).href`. Return `url: studioUrl`, `planUrl`, `studioUrl` and all existing starter fields. Do not change `matches`, filtering, limits or order.

In `public-catalog.ts`, keep `catalogOutputSchema` intact and derive `starterCatalogOutputSchema` from it with optional `planUrl` and `studioUrl` string-URI item properties. In `app/mcp/route.ts`, advertise the extended schema only for `kinnso_search_starters` and the original schema for guides, articles and places. Leave `required`, `additionalProperties`, input schema, tool names and `readOnlyHint` unchanged.

- [ ] **Step 4: Run the tests to verify they pass**

Run the Task 1 command. Expected: PASS for MCP and JSON parity, exact Japanese Nara links, all locales, non-starter omissions and schema checks.

- [ ] **Step 5: Commit**

```bash
git add -- apps/journeys/lib/agent-connect/catalog.ts apps/journeys/lib/agent-connect/public-catalog.ts apps/journeys/app/mcp/route.ts apps/journeys/tests/agent-starters.test.mjs apps/journeys/tests/agent-mcp.test.mjs apps/journeys/tests/agent-catalog.test.mjs
git commit -m "Add explicit planning and creator starter handoffs" -- apps/journeys/lib/agent-connect/catalog.ts apps/journeys/lib/agent-connect/public-catalog.ts apps/journeys/app/mcp/route.ts apps/journeys/tests/agent-starters.test.mjs apps/journeys/tests/agent-mcp.test.mjs apps/journeys/tests/agent-catalog.test.mjs
```

### Task 2: Agent guidance and skills v1.3.0

**Files:**
- Modify: `apps/journeys/app/mcp/route.ts`
- Modify: `apps/journeys/public/skills/kinnso-trip/SKILL.md`
- Modify: `apps/journeys/public/skills/kinnso-guide/SKILL.md`
- Modify: `apps/journeys/tests/agent-mcp.test.mjs`

**Interfaces:**
- Consumes: Task 1 item fields `planUrl`, `studioUrl` and legacy `url`.
- Produces: both portable skill frontmatters with metadata version `1.3.0`; updated starter tool description and skill instructions.

- [ ] **Step 1: Add failing guidance assertions**

In `agent-mcp.test.mjs`, change the portable-skill version expectation from `1.2.0` to `1.3.0` and keep the version-format assertion.

In `portable skill examples validate against the shared draft contract`, keep the existing checks and add that both skill texts contain `planUrl`, `studioUrl`, `Plan my trip`, `Create a private guide`, `Opening either link`, `saves nothing` and `equals the legacy`. Assert `kinnso-trip` tells the agent to offer `planUrl` first for personal planning and `kinnso-guide` offers `studioUrl` first for guide creation. Strip backticks from each text and assert neither contains the old instruction "Offer the returned url as a link to Studio".

Add a tool description check in the MCP tools/list or portable skill test that `kinnso_search_starters` mentions both `planUrl` and `studioUrl`, says opening a link saves nothing and keeps `readOnlyHint` true.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --experimental-strip-types --test --test-name-pattern "portable skill|four strict public tools|stateless MCP" tests/agent-mcp.test.mjs`

Expected: FAIL because both skills still declare version `1.2.0` and only describe the creator `url`.

- [ ] **Step 3: Update the tool description and skill paragraphs**

In `app/mcp/route.ts`, set `descriptions.starters` to: `Find reviewed Kinnso route starters by route, stop, city or source headline. Each item includes planUrl for the guest Plan my trip review and studioUrl for the creator guide editor; url is the legacy alias of studioUrl. Opening either link is navigation only and saves nothing. Cite the original sourceUrl and attribution.`

In each skill, keep the intro, draft JSON example and draft-import instructions. Replace only the starter-route paragraph with the following intent rules.

For `kinnso-trip`: Offer `planUrl` as Plan my trip when the person wants to consider or customize the route personally. Explain that it opens a guest review page where the person can sign in or continue to an editable private itinerary. Offer `studioUrl` as Create a private guide when the person wants to write a creator guide instead. `studioUrl` equals the legacy `url` field. Opening either link creates no draft, saves nothing and books nothing. Creation, saving, submission, publication and booking each require separate human action. Never construct or rewrite these links; use the returned values.

For `kinnso-guide`: Offer `studioUrl` as Create a private guide when the creator wants to write a guide. Offer `planUrl` as Plan my trip when the person wants to consider or customize the route personally instead. `studioUrl` equals the legacy `url` field. Opening either link creates no draft, saves nothing and books nothing. Creation, saving, submission, publication and booking each require separate human action. Never construct or rewrite these links; use the returned values.

Both paragraphs retain the existing requirement to show the localized `title`, ordered `summary` stops, Kinnso attribution and original `sourceUrl`, and to keep handoff links with query parameters out of imported `sourceUrl` fields. Bump `metadata.version` in both files to `"1.3.0"`.

- [ ] **Step 4: Run the focused tests and the plan verification**

Run: `node --experimental-strip-types --test tests/agent-mcp.test.mjs tests/agent-starters.test.mjs tests/agent-catalog.test.mjs tests/discovery-tools.test.mjs tests/discovery-report.test.mjs`

Expected: PASS, including both skill examples against the shared draft parser and the unchanged read-only aggregate-only discovery metrics.

Run: `npm test`, `npm run typecheck` and `npm run build` if the repository dependencies are installed.

Expected: all tests pass. Existing warnings and platform skips may remain.

Confirm `git diff --check` reports no whitespace errors and the task diffs touch only the planned catalogue, schema, route, skill and test files. Confirm no sitemap, robots, MCP migration, hosted configuration, production settings or new route changed.

- [ ] **Step 5: Commit**

```bash
git add -- apps/journeys/app/mcp/route.ts apps/journeys/public/skills/kinnso-trip/SKILL.md apps/journeys/public/skills/kinnso-guide/SKILL.md apps/journeys/tests/agent-mcp.test.mjs
git commit -m "Route traveller and creator agent starters to the right handoff" -- apps/journeys/app/mcp/route.ts apps/journeys/public/skills/kinnso-trip/SKILL.md apps/journeys/public/skills/kinnso-guide/SKILL.md apps/journeys/tests/agent-mcp.test.mjs
```
