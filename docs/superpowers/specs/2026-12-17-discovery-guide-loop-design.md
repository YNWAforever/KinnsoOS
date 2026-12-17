# Compounding discovery-to-guide loop design

**Status:** approved for implementation planning
**Date:** 2026-12-17
**Baseline:** merged production revision `60850d401e0fdf9ab3bfa4f8719b87f8e8b47574`

## 1. Intent

Create a repeatable discovery wave that turns verified travel demand into useful public answers, reviewed place-linked guides, and retrievable agent results. Each wave should improve a small number of existing Journeys pages and guide matches based on real search and discovery evidence, then measure whether search engines and AI agents find and reuse the improved material.

The purpose is to compound useful content and supply while voluntary signup stays disabled, the production traveller pilot stays closed, and v2 journey tracking stays off. The phase measures discovery and retrieval. It does not claim traveller conversion, demand validation, retention, or revenue.

## 2. Current baseline

- Journeys production serves the hardened dormant release. The voluntary interest flow is present but disabled, the production pilot remains closed, and the v2 journey-flow boundary remains off.
- Kinnso.ai, Remix, and the original Kinnso.ai article canonical URLs remain live. The SEO migration and publisher cutover remain on hold.
- Journeys already has a 20,000-place library across 2,000 city areas, public Places and Readings directories, eligible city pages, source-backed planning questions, reviewed guide starter recipes, creator/guide editing and publishing, and a matching-guide shelf for saved trips.
- The public agent surface already includes `POST /mcp`, the read-only `/api/agent-catalog` endpoint for guides, articles, and places, and the `kinnso-trip` and `kinnso-guide` skills.
- The editorial archive has reviewed original article links and native article copies with withdrawal controls. The agent catalogue uses reviewed references with expiry and withdrawal rules.
- Operations has a private discovery dashboard for crawler requests, agent searches and returned references, and consented referrals. The Journeys Search Console property is `https://kinnso-os.vercel.app/`, and the approved weekly connected report runs Monday at 09:00 Hong Kong time.
- The current public discovery policy is intentionally narrow. The sitemap contains 415 URLs, the robots allowlist matches it, individual place details and preview hosts stay closed, and copied Kinnso.ai articles remain noindex and name the original URL as canonical.
- There are no external users or confirmed human traveller participants. A manual internal dogfooding pass remains `NOT_RUN`.

The missing piece is a repeatable loop from evidence to action. Planning answers, guide starter recipes, guide publication, curated agent references, and weekly reporting exist separately. A material change can still fail to connect the source answer, Places, a reviewed guide, an agent query, and a measurable before-and-after decision.

## 3. Goals

1. Run one complete, evidence-led discovery wave across at most three opportunity clusters.
2. For each selected cluster, improve an existing eligible Journeys page in its target locale with verified source-backed answers and clear links to Places and Studio planning entry points where the current product already supports them.
3. Turn each cluster’s strongest verified source into at least one reviewed guide starter and one human-approved, Kinnso-attributed published guide that is correctly matched to its destination and trip shelf when suitable creator supply exists. If no approved author or review is available, record the supply gap and do not publish placeholder content.
4. Make the same verified places, guides, and source references discoverable through the existing public MCP and JSON agent catalogue for the selected locales.
5. Produce a private wave brief and a 28-day readout that compares target pages with comparable unchanged pages and reports search, crawler, agent retrieval, indexing, and content-quality outcomes separately.
6. Leave the 415-URL discovery inventory, canonical and hreflang rules, robots allowlist, legacy sites, dormant signup, closed pilot, v2 tracking, booking request-only model, and payment boundaries unchanged.

## 4. Non-goals and anti-goals

- No new indexable route class, sitemap membership change, robots change, canonical change, hreflang change, or Kinnso.ai to Journeys SEO migration.
- No Kinnso.ai or Remix changes. No redirects, cutover rehearsals, DNS changes, or publisher canonical switches.
- No voluntary-interest enablement, production pilot activation, invitations, v2 consent grant, journey-flow event, or new tracking counter.
- No payments, paid scans, automatic booking, automatic publishing, or new creator/merchant marketplace promises.
- No mass programmatic article generation. Content decisions start from real evidence and verified sources.
- No hard-coded factual claims such as opening hours, fares, schedules, or availability unless verified and dated. A place reference is not a guarantee of current operating conditions.
- No new raw prompts, search terms, referrers, IP addresses, visitor IDs, or personal data. Search Console exports, raw performance data, guest credentials, and private evidence remain outside Git, the source package, and chat.
- No claim that crawler requests, agent search results, referrals, or page impressions prove inclusion in an AI answer, citations, rankings, traveller use, or commercial conversion.
- No automatic AI publication. Human editorial review and confirmation remain required for answers, guide starters, guide publication, source attribution, and withdrawals.

## 5. Constraints

- Keep `KINNSO_JOURNEY_FLOW_ENABLED` absent or false, `KINNSO_TRIP_INTENT_PUBLIC_ENABLED` absent or false, and the public signup capability absent. No production pilot run or invitation is created.
- Keep the current discovery crawl boundary. Existing 415-URL membership, canonical and hreflang output, robots allowlist, preview closure, and source archive rules must remain identical.
- Improve existing eligible pages and existing public guide/article surfaces. If an opportunity requires a new URL class or a change to indexability, stop that work and request a separate SEO and indexing decision.
- Use existing editorial, Places, starter, guide, agent-catalogue, and measurement structures. No database migration or new public API is planned. If implementation discovers a required schema gap, stop for separate approval.
- Preserve source identity and withdrawal behavior. Original Kinnso.ai articles remain canonical for copied content. Withdrawn, held, wrong-locale, unresolved-rights, or expired references must not be introduced or restored.
- Keep public agent searches read-only and source-attributed. No MCP tool may publish, edit a saved trip, book, pay, or change ranking.
- Human editorial approval is required before publication. When a Kinnso-attributed editorial seed guide is used, record its accountable owner and keep creator attribution honest. No synthetic creator profile is invented.
- Personal and private data stays outside public search results, logs, prompts, and repository artifacts.

## 6. Approaches considered

### Approach A: Compounding discovery-to-guide loop — selected

Use search and agent evidence to select a few existing eligible pages, improve verified answers and place links, create reviewed guide starters and human-approved guides, refresh agent retrieval for the same material, and judge results after a measured 28-day window.

This creates durable reach from assets the product already owns, works without external travellers, and keeps every current production boundary intact. Its cost is editorial discipline, verification work, and a slower feedback loop than adding features.

### Approach B: Automated QA and reliability closure

Exercise the real traveller journey with disposable accounts and isolated databases, close P0/P1 friction, and prepare a short human facilitator script.

This improves reliability and confidence. It creates little new discovery reach or commercial learning and final usability and accessibility judgments remain human work.

### Approach C: Curated creator and brand agent supply pilot

Prepare a small set of creator guide briefs and brand offer workflows through the editorial workspace and SMEassistant, connect them to public agent discovery, and use request-only booking actions.

This tests the supply side of the creator-to-brand-to-traveller concept. It depends on real partners and operational follow-up, which are not currently available, and fixtures alone would not prove demand.

### Selection

Approach A is selected for this phase. It produces compounding reach and uses the existing content and agent surface without requiring external participants or new production permissions. Approach B remains useful as focused regression work inside releases. Approach C becomes a later phase once discovery evidence identifies specific creator and brand opportunities.

## 7. Selected design

### 7.1 One 28-day wave at a time

Run one wave at a time across at most three opportunity clusters. A cluster is a coherent destination-and-intent theme, not a keyword bucket. Examples are a specific city neighborhood with several source-backed planning questions or a practical travel theme with a clear place set and guide opportunity. The first wave’s exact clusters are selected from the private baseline rather than hard-coded in this design.

The implementation agent prepares the private baseline and opportunity brief using the existing connected Search Console and private discovery reports. It then brings the three proposed clusters, target existing URLs, locales, sources, Place sets, control pages, and guide feasibility to the owner for approval. No cluster IDs, editorial copy, starter rows, or guide work are committed before that brief is approved. The implementation plan therefore treats cluster selection as an explicit gated first step, not as a guess.

| Stage | Timing | Output |
| --- | --- | --- |
| Baseline and opportunity brief | Days 0–2 | A private brief with 28 complete baseline days, candidate clusters, score rationale, target existing pages and locales, source and rights checks, existing coverage, control pages, and stop conditions. |
| Answer, source, and guide loop | Days 3–10 | Reviewed source-backed answer improvements on existing eligible pages, place connections, reviewed starter recipe(s), and at least one human-approved Kinnso-attributed guide per cluster when a responsible editorial seed is feasible. Gaps are recorded honestly. |
| Agent retrieval check | Days 10–14 | Fixed public queries through both the MCP and JSON catalogue confirm correct locale, source attribution, place/guide discovery, withdrawal exclusion, and empty/partial behavior. Existing skills remain accurate. |
| Measurement and decision | Weeks 3–4 | Monday 09:00 Hong Kong-time reports, a 14-day checkpoint, and a 28-day continue, iterate, or stop decision recorded in private storage. |

No second wave begins until the first wave’s 28-day decision is recorded. A wave does not automatically grow because code shipped. It grows only when the measured and reviewed evidence supports another wave.

### 7.2 Cluster selection

The opportunity brief ranks candidates using evidence already available to the owner:

- **Search demand.** Existing Search Console impressions, clicks, CTR, and average position for the exact Journeys property, considered with seasonality and reporting lag. The generative AI subset is reviewed separately and never added to Web totals.
- **Agent and crawler signal.** Aggregate public crawler document requests, public MCP initialization/tool activity, empty searches by locale and kind, and returned-reference coverage. No prompts or raw search terms are collected.
- **Existing product coverage.** Whether at least one existing eligible city, readings, or place surface in the target locale can carry the improvement without adding an indexable URL class.
- **Source strength.** At least one verifiable original Kinnso.ai article or official public source supports the answer and guide, with clear locale, attribution, rights, and withdrawal state. Undated or conflict-prone facts are excluded.
- **Place and Studio fit.** Enough active Places in the city for a useful itinerary and an existing supported Studio entry point. No new destination approval is invented.
- **Guide supply gap.** Whether a matching published guide is absent, weak, stale, or not eligible. The brief records whether a reviewed Kinnso-attributed editorial seed can be created through existing controls when no external creator is available.
- **Risk.** Prefer evergreen planning questions. Exclude live prices, transport disruption, opening-hours claims without current verification, medical, legal, safety-critical, or disputed claims.

Each brief selects at most three clusters and names the target locales. Locale selection follows evidence and existing reviewed content. This phase does not force all seven languages for every cluster.

### 7.3 Source-backed answer and Place loop

For each selected cluster, update existing eligible discovery content through the current content structures:

- Add or improve a concise planning question and answer in the target language using the existing `PlanningNotes` model and reviewed source data.
- Cite the original or official source next to the answer. State only what the source supports and avoid unverified hours, prices, schedules, or permanent conditions.
- Include an existing **Plan with Studio** or plan-around-this-question action only where the current city, destination, Place, and trip-intent path already permits it. Do not enable a dormant pilot or public trip-intent flag to make a link work.
- Keep the page’s existing canonical, hreflang, robots, and sitemap behavior unchanged. The page already owns that eligibility; this phase does not add a new public route.
- Keep Kinnso.ai originals canonical. Reviewed native copies, when used, remain noindex and obey existing withdrawal checks.

The implementation should use the existing `planning-notes-data` and `PlanningNotes` rendering contract. New tests should prove locale isolation, source rendering, existing Studio context, and unchanged discovery metadata rather than adding a second answer system.

### 7.4 Reviewed guide starter and seed-guide loop

Turn the same verified source into a practical guide opportunity:

- Add or refresh a reviewed guide starter using the existing recipe shape: exact source article ID and locale, localized title, route, and ordered active Place IDs in the same city and eligible destination.
- Existing source locale, withdrawal, URL, Place visibility, and city checks remain mandatory. A missing or inactive Place does not silently disappear from a starter.
- Implementation work may draft original source-backed copy, starter routes, and guide outlines with citations for review. A named human editor verifies the copy, route, sources, attribution, locale, stop order, and practical cautions and confirms publication. The implementation agent never approves its own public editorial output.
- The guide is published through the existing guide workflow with honest Kinnso/editorial attribution, `trip_match_visible` set only after review, and destination matching only through the existing approved destination mapping.
- If a responsible editorial author is unavailable or the route cannot be verified, the brief records a **guide supply gap**. A placeholder or fabricated creator is not published.
- Guide starters appear where the existing product already links them. Public guide publishing and matching follow their existing visibility, creator-status, version, withdrawal, and rendered-language checks.

No new creator marketplace or paid assignment feature is introduced in this phase.

### 7.5 Agent retrieval alignment

The same verified cluster should be discoverable through both public agent transports:

- Public guide, article, and Place searches continue to work through `POST /mcp` and `/api/agent-catalog`.
- If the cluster is included in the curated public reference snapshot, update its reviewed source identity, URL, locale, attribution, and expiry through the existing reference process. Reverify original locale, identity, publication window, rights, and withdrawal state before change.
- If the cluster is already retrievable through the broader public archive, guide, or Place search without adding a curated reference, prefer that simpler path.
- Update the public `kinnso-trip` and `kinnso-guide` skills only when commands, inputs, or safe workflow guidance change. Do not bump a skill version for a content-only wave.
- Verify representative fixed queries in each target locale. Confirm the correct result locale, stable URLs, source attribution, no held or withdrawn item, and honest `empty`, `partial`, or `unavailable` behavior.
- Use the existing QA exclusion mechanism for verification traffic. Never mix monitoring requests with production discovery totals.

### 7.6 No new tracking

This phase adds no analytics, consent, cookie, event, or profiling mechanism.

- `KINNSO_JOURNEY_FLOW_ENABLED` remains off. No journey-flow event or v2 consent is written.
- No new table, counter, browser event, or third-party script is introduced.
- The only measurement sources are existing Search Console data, the existing private Operations discovery report, existing public agent verification, and explicitly approved private editorial review records.
- If a metric is unavailable, the report says unavailable. It does not become zero.
- Because v2 tracking is off, individual journeys, per-user conversion, retention, and causal attribution across a session are `NOT_MEASURED_V2_OFF`.

## 8. Measurement and decision

### 8.1 Baseline and comparison

The private wave brief records a baseline of 28 complete days before the first content change. It includes:

- Search Console clicks, impressions, CTR, and position for target pages and comparable unchanged control pages, using the exact Journeys property.
- Indexed eligible-page coverage, sitemap processing, and canonical-selection checks available from Search Console or URL inspection. Keep the legacy Kinnso.ai property separate.
- Private discovery dashboard totals for declared crawler document visits, MCP and catalogue activity, empty or partial searches by locale and kind, and returned references.
- Current Places, answers, starters, eligible published guides, destination/trip-match visibility, and agent-reference coverage for each candidate cluster.
- A matched set of unchanged control pages with similar city, locale, intent, and traffic profile where possible.

The after-window uses the same 28-day length and comparable weekdays. Google data is used when finalized. Search Console Web totals and the generative AI scope are reported separately. With low volume or missing data, the report marks the comparison inconclusive rather than inferring a result from one day or raw requests.

### 8.2 Weekly report

Use the existing Monday 09:00 Hong Kong-time report and connected Google account access. Each wave report includes:

- A short status for each cluster: planned, content published, guide published or gap recorded, agent verification complete, or measurement complete.
- Search Console changes for targets and controls, with reporting lag and sample-size caveats.
- Discovery dashboard changes for crawler requests, agent searches, empty or partial results, and references returned.
- Fixed-query agent verification results for both MCP and JSON catalogue, plus confirmation that withdrawal and locale checks pass.
- Any indexability, canonical, robots, source, translation, or guide-matching regression.
- Global boundaries: 415 discovery URLs, unchanged robots and canonical baseline, dormant signup, closed pilot, v2 off, and unchanged legacy sites.
- A plain-language next action: continue, iterate a named cluster, stop, or mark inconclusive.

Only aggregated and already-approved reporting categories belong in chat or private summaries. Raw exports, credentials, personal details, prompts, and raw observations stay in approved private storage.

The implementation agent produces the private baseline brief, the 14-day checkpoint, and the 28-day readout in the existing ignored private Journeys records location, using only existing Search Console and Operations report access. The owner reviews the summary and makes the wave decision. No new database table, API, dashboard, or tracking source is added for the brief or readout.

### 8.3 Exit decision

After 28 complete comparison days, record one decision for the wave:

- **Continue or expand:** All clusters preserve correctness and privacy boundaries, each has a reviewed useful answer and guide outcome or an explicit supply gap, and at least two clusters show directional discovery improvement relative to controls in search, agent retrieval, or both. The decision may authorize a second three-cluster wave after a fresh brief.
- **Iterate:** One or more clusters have complete content but weak indexing, incomplete guide matching, missing agent results, or mixed signals. Fix only the named gap and observe another measured window.
- **Stop or revert a cluster:** A wrong locale, source attribution, canonical, robots, withdrawal leak, broken guide mapping, unsupported claim, or broken agent result appears. Restore the previous reviewed content and keep the boundary closed.
- **Inconclusive:** Volume, reporting lag, or missing evidence prevents a reliable comparison. Do not expand on anecdote. Repeat a measured window after the named data gap is resolved.

Expansion authorization is separate from a green release. This phase completes with one reviewed wave, a recorded readout, and a clear decision.

## 9. Likely touchpoints

The implementation plan should first audit these existing surfaces and reuse them:

| Surface | Existing responsibility | Expected phase change |
| --- | --- | --- |
| `apps/journeys/lib/places/planning-notes-data.ts` and `apps/journeys/app/[locale]/places/PlanningNotes.tsx` | Source-backed planning questions, citations, localized display, Studio handoff | Add/upgrade only the reviewed wave answers without changing discovery membership. |
| `apps/journeys/lib/editorial/starters.json` and `starters.ts`, plus the guide editor and publish flow | Reviewed source-to-guide starters, Place validation, human publication | Add or refresh reviewed wave starters and human-approved seed guides when a responsible editorial author is available. |
| `apps/journeys/lib/agent-connect/catalog.ts`, `references.ts`, public MCP, and `/api/agent-catalog` | Public locale-aware guide/article/Place retrieval, curated source references, withdrawal checks | Update only the selected reviewed references or verify existing broader retrieval. Keep public search read-only. |
| `apps/journeys/public/skills/kinnso-trip/SKILL.md` and `kinnso-guide/SKILL.md` | Agent instructions for public search and draft proposals | Change only if commands or safe workflow guidance change. |
| Operations discovery report, Search Console connection, and weekly private report | Existing aggregate measurement and approved reporting | Add the wave brief and readout workflow without new tracking or stored prompts. |
| Existing tests for discovery metadata, starters, guide matching, public agent catalog, withdrawals, and source archives | Correctness and boundary checks | Add targeted checks for the wave’s locale, source, Place, guide, agent result, and unchanged 415/robots/canonical baseline. |

No production schema change, new public route class, or automatic publishing path is planned. If the audit finds that one of these existing surfaces cannot express a required action safely, stop that segment for a separate design decision.

## 10. Operational inputs

The phase can prepare the private brief and implementation locally. Before publishing a wave, the owner or delegated editorial reviewer must supply:

- selection approval for the three clusters and their target locales,
- a named editorial reviewer and honest attribution for any Kinnso-attributed seed guide,
- source and rights review for each official or original Kinnso.ai reference,
- confirmation of the target destination and trip-match mapping when a new guide is published,
- the normal production release approval.

The measurement owner uses the existing connected Search Console and discovery report. No credentials are copied into the repository.

### First-wave publisher decision

Seed guides need an existing named human editorial publisher. If the owner names one before the guide step, that person reviews and confirms the seed guide through the existing guide workflow. If no publisher is named, the wave ships the reviewed answers and guide starter recipes, helps expose any existing eligible guides through the agent catalogue, and records the missing published-guide supply as a gap. The implementation does not invent a creator account, public profile, or editorial identity.

**Owner decision, 2026-12-17:** Use the fallback for the first wave. No human publisher is named, so the wave ships reviewed guide starter recipes and records any missing published-guide supply as a gap. Do not publish a seed guide or invent a creator/editorial identity. The other parts of the loop proceed: reviewed source-backed answers, Place and Studio connections, starter recipes, existing-guide discovery where eligible, agent retrieval verification, and measurement.

## 11. Stop conditions

| Event | Response |
| --- | --- |
| Discovery sitemap remains different from 415 URLs, robots allowlist changes, or canonical/hreflang behavior drifts | Stop the release. Restore the prior discovery configuration and review before continuing. |
| Wrong locale, translation, source identity, attribution, or unsupported factual claim | Withhold the affected content, correct or remove it, and rerun locale/source verification. |
| Withdrawn article, held source, inactive Place, or unpublished/mismatched guide appears | Remove or hide the affected derived content immediately using existing withdrawal and unpublish controls. |
| Guide has no responsible human reviewer, mismatched destination, or incorrect trip-match visibility | Keep it unpublished and record the supply gap. |
| Public MCP or JSON catalogue returns removed content, wrong locale, wrong source, or misstates availability | Fix the references and verify both transports before re-enabling the wave. |
| Any journey-flow event or v2 consent is written | Stop measurement, confirm the closed boundary and zero delta, reconcile, and keep v2 off. |
| Search Console or private report data leaks into Git, source archives, prompts, or public output | Remove it, rotate any exposed credential if relevant, and review the storage path. |
| Search, crawler, or agent data is missing or too noisy | Mark the result inconclusive. Do not claim discovery success or expand the wave. |
| Performance reduction, indexing loss, or guide mismatch appears | Pause that cluster, compare against controls and seasonality, correct or revert, and keep the other boundaries closed. |

## 12. Definition of done for the first wave

The first wave is complete when:

- A private opportunity brief and baseline exist for three clusters, with target locales, sources, controls, rights/withdrawal checks, and guide feasibility.
- Each cluster has reviewed source-backed answer improvements on existing eligible pages, valid Place/Studio links where supported, and verified source citations.
- Each cluster has either a reviewed starter and a human-approved, correctly matched guide, or a documented guide-supply gap with no placeholder publication.
- Public MCP and `/api/agent-catalog` return correct locale, source, place, and guide results for fixed verification queries, and withdrawal/empty/partial behavior remains safe.
- Automated checks confirm the 415-URL discovery baseline, robots, canonical/hreflang, source archive, and legacy sites are unchanged, and no v2 tracking, signup, pilot, or new analytics event is enabled.
- The existing weekly report includes a 14-day checkpoint and a 28-day readout with final `continue`, `iterate`, `stop/revert`, or `inconclusive` decision.
- Production deployment, if any, occurs only after green checks and separate release approval. No evidence is described as conversion, retention, or AI-citation proof.
