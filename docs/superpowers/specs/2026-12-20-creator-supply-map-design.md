# Creator supply map and published guide coverage

Status: proposed for owner approval  
Date: 2026-12-20  
Baseline: merged local parent `a6f689bc8b306b4fd780474dd93e943290ab79b3`  
Selected approach: Option 1, creator supply map and guided completion path

## 1. Intent

The traveller path now distinguishes exact reviewed-Place overlap from destination fallbacks. Creators can open any validated starter route as a private draft, see which reviewed routes their draft covers and use the existing readiness and preview checks before publication.

Creators still lack the other half of that picture. The authenticated Studio shelf lists every reviewed starter with the same action. A creator learns that a route has no eligible published guide only after starting a draft and checking the traveller result. The connected-journey review recorded no topic-specific published guide for Nara, West Kowloon and Kuala Lumpur on December 17. That is a content-supply observation, not a measure of demand.

This phase gives authenticated creators one factual view of current published guide coverage for each reviewed starter. It then carries the same published-coverage context into the guide editor beside the creator's own draft coverage. The creator can see what public material already exists, choose a private draft from the same reviewed source and complete the existing authoring and publication checks.

## 2. Current state

- `starters.json` contains nine approved route editions in Japanese, English, Taiwan Chinese and Hong Kong Chinese. The inventory validates the exact active archive edition, original Kinnso.ai canonical URL, locale and ordered active Places in one shared city.
- The authenticated Studio overview and Guides list render the validated starter shelf in language groups. Each card keeps the original route and stop text, source attribution and `Use this route` action. The existing action performs navigation only. It does not create or publish content until the creator reviews and confirms the private draft inside Studio.
- The guide editor already accepts a reviewed starter into a private draft with its route title, city and ordered reviewed Places. It shows a private `Reviewed starter coverage` panel for routes the current draft overlaps. The existing `Before publishing` checks, preview, attribution and explicit publication confirmation remain responsible for determining whether a draft is complete.
- Exact guide matching uses `public.kinnso_trip_guides_by_places` to read eligible current published guides containing requested reviewed Places. The application revalidates the ranked current version through the anonymous public guide reader. The migration and rollback fixture exist only in the local branch. They have not run against a database in this worktree.
- The production discovery decision, voluntary signup, traveller pilot and v2 tracking remain on hold or off.

The missing creator-facing fact is public guide coverage before starting a draft. The existing editor panel answers what a draft covers. It does not answer what eligible published supply already exists.

## 3. Goals

- Show each validated reviewed starter's current eligible published guide coverage in the existing authenticated Studio shelf.
- Distinguish no exact published coverage, partial reviewed-stop coverage and complete reviewed-stop coverage without using demand estimates or quality scores.
- Put routes with no confirmed published coverage first within the existing language groups so uncovered reviewed routes are easy to find. Preserve recipe order when coverage states tie.
- Keep the existing private-draft handoff available for every route, including routes with partial or complete published coverage.
- Carry the same published-coverage fact into the guide editor beside the current draft's route coverage.
- Reuse the current exact matching eligibility, current-version revalidation, source withdrawal and creator visibility rules.
- Keep the work private to authenticated creator Studio pages, anonymous for backend guide reads, and bounded to the existing public guide surface.
- Keep public URLs, the 415-path sitemap, robots, canonicals, hreflang, tracking, publication and production controls unchanged.

## 4. Non-goals and anti-goals

- No demand scores, search volume, traffic estimates, saved-trip counts, booking interest, creator ranking, popularity ranking or guaranteed work.
- No automatic guide creation, automatic title or description writing, AI generation, starter-to-guide copying beyond the existing private draft handoff, automatic publication or placeholder creator.
- No claim that a published guide is good, current in every fact, localized in a particular language or visible on a traveller shelf in every deployment configuration.
- No new guide language inference. Published guide records do not reliably state authored language. Coverage describes reviewed Place content only.
- No new public page, API, MCP tool, JSON catalogue item, sitemap URL, robots rule, canonical, hreflang or structured-data claim.
- No new database table, column, function or hosted migration. The design consumes the existing exact-match read. If implementation finds that read insufficient, stop for separate schema approval.
- No creator assignment, direct message, application, marketplace promise or Operations ranking of creators.
- No change to voluntary signup, the closed production traveller pilot, v2 tracking, booking scope, payments, paid scans, scheduled jobs, Kinnso.ai, Remix or the SEO migration.
- No production promotion in this phase.

## 5. Constraints and safeguards

- The shelf remains server-rendered only for the existing authenticated creator-role and connected-creator-capability path. It adds no route open to travellers, anonymous visitors or other roles.
- Public coverage and the representative public guide are public catalogue facts. They use only anonymous public backend reads. Creator draft content, account identity, devices, saved trips, notes, dates and private source briefs never enter the supply read.
- A guide counts only when it satisfies the current exact public matching rules, including an active creator with a public profile, public non-demo status, an eligible current published itinerary version, non-withdrawn source and readable Place stops. Destination-only cards and summary guides without reviewed stop identities do not count.
- Coverage is a fresh server-side snapshot at page render time. No supply table or long-lived cache is introduced. Withdrawal, unpublishing or a new guide version is reflected on the next Studio render.
- Exact matching availability and content coverage are separate facts. The Studio supply status describes public content and does not enable, disable or promise the traveller matching feature. The existing server access and matching gates remain the only authority for a traveller shelf.
- Inventory validation remains authoritative. An unavailable archive or active Place set still removes the affected starter exactly as it does today. Supply metadata never keeps a withdrawn or invalid starter visible.
- Published coverage never changes draft readiness, blocks publication or changes creator attribution. A creator may publish another legitimate guide for a covered route.
- English and Hong Kong Chinese Studio labels are localized. Route, source and public guide text stays in its authored language with language markup where applicable.

## 6. Approaches considered

### 1. Creator supply map and guided completion path — selected

Add public coverage context to the existing authenticated Studio starter shelf and editor coverage panel. This works without external creators, uses reviewed routes the product already owns and makes the missing-guide state visible before authoring begins. It can be tested with public fixtures and needs no new writer or schema.

The trade-off is that software does not create an accountable author. A route can remain uncovered until a real creator or named editorial owner performs the work. The supply map makes that gap honest and easy to act on.

### 2. Japanese-first creator Studio

Localize the creator onboarding, editor, validation, preview and publication states in Japanese. This could help Japanese-speaking creators author for the Japanese starter routes.

It is a large translation and interaction project. Current evidence does not show that interface language is the main supply blocker. The starter shelf already keeps Japanese route and stop text while exposing the authoring action. Revisit Studio localization after supply work or internal evidence identifies language friction.

### 3. Human-reviewed draft assistance

Use the private agent inbox or Studio assistance to prepare a private guide proposal from an approved starter and licensed source for a creator to review and publish.

This may reduce authoring effort substantially. It adds provider costs, source-grounding rules, editing review, moderation and another private submission path. It fits better after the supply map identifies routes and an accountable creator exists to judge the proposal.

## 7. Published coverage model

### 7.1 Reviewed stop identity

Each validated starter already supplies its ordered active Places. The coverage calculation first takes the distinct canonical Place UUIDs for that route. The reviewed stop count is the size of that distinct set. Repeated reviewed Places count once.

A guide covers a reviewed Place when its current public itinerary contains an active reviewed stop with the same canonical `placeId`. A guide may include other stops, other days or a different order and still cover the reviewed route. Text titles alone, destination names, city labels and similarity do not count.

A public guide qualifies through the same exact matching rules used for a traveller shelf. The implementation should reuse or extract the existing server-side eligibility and anonymous current-version revalidation, rather than maintain a second definition of a public match.

### 7.2 Coverage states

Each starter edition has one of four private display states.

| State | Fact shown to the creator |
| --- | --- |
| `covered` | A currently eligible published guide includes every distinct reviewed stop in this starter. |
| `partial` | A currently eligible published guide includes some reviewed stops, and no eligible published guide in the exact ranking covers all of them. |
| `uncovered` | The exact published-guide read completed successfully and no eligible current guide includes any reviewed stop. |
| `unavailable` | Coverage could not be confirmed from the current read. The creator may still use the starter. |

`covered` and `partial` also carry one representative public guide reference and the matched reviewed stop count. The reference contains only public fields needed for display: guide identity, public title, creator handle and a Studio-locale guide link. It never includes private source briefs, drafts, unsaved edits or unpublished versions.

The representative is the first fully revalidated guide in the existing exact ranking. The database ordering already puts greater distinct reviewed-stop overlap first, then the existing publication recency and stable guide identity. The first valid row therefore supplies the strongest coverage for the route. The supply card reports one representative and does not claim a total number of matching guides.

An uncertain or malformed exact row is never reported as `uncovered` or ignored in favour of a weaker row. If an earlier candidate cannot be confirmed, the route is `unavailable` for this render. A confirmed complete guide can establish `covered`. An empty successful result establishes `uncovered`.

### 7.3 Read shape and performance

The supply reader runs on the server as part of the existing Studio page render. It reads the existing validated starter projection, deduplicates routes that share the same distinct reviewed Place set, reads the existing exact published-guide ranking anonymously and revalidates only the candidate needed to establish that set's representative. The current nine editions share some Place sets, so the implementation must not issue one browser request per card.

The existing read accepts a bounded set of reviewed Place IDs and returns a bounded ranked result with the current visible version. The implementation should use that read directly. It must not call a public HTTP route from the server, add a browser call from each card or invent a second ranking query.

The supply read has its own small result union so a failure is distinct from confirmed no coverage. Backend configuration absence, network failure, malformed data, a version mismatch, an unavailable public guide read or an absent exact-match function produces `unavailable`. It does not collapse to `uncovered`.

The calculation does not depend on whether traveller shelf matching is enabled for the current deployment. It is factual public-content coverage for creators. Studio copy must not say that a traveller can currently open a shelf. Existing product configuration continues to control every traveller surface.

## 8. Studio starter shelf

The existing `Reviewed starter routes` shelf on the authenticated Studio overview and Guides list becomes the supply map. It keeps the existing heading, source links, ordered stops, original-language text and `Use this route` action. A short note explains that published coverage reflects current eligible public guides and does not measure demand.

Each starter card gains one text status before the source/action area.

```text
日本語
No eligible published guide yet
2 reviewed stops

Route title
1 First reviewed stop
2 Second reviewed stop
Source article title ↗

[ Use this route ]
```

For partial or complete coverage, the card shows one public guide reference beneath the status.

```text
Best eligible guide covers 1 of 2 reviewed stops
Published guide title · @creator-handle
View published guide →
```

For complete coverage the status says that one eligible published guide covers every reviewed stop. For unavailable supply it says coverage could not be checked. It does not display `No guide yet` with an uncertain read.

Status meaning is always present in text. The interface may add an icon or visual accent, but colour alone never communicates the state. The public guide link opens the existing guide page in the current Studio account language with an accessible name that includes its title. Its target is the existing guide route. Opening it is normal navigation and creates or changes nothing.

Within the existing Japanese, English and Traditional Chinese groups, cards sort by confirmed supply state in this order:

1. `uncovered`
2. `partial`
3. `covered`
4. `unavailable`

Recipes in the same state retain their current `starters.json` order. Group order and every source validation rule stay unchanged. When published coverage is globally unavailable, all cards keep their original recipe order and retain a single shelf-level notice. If only one Place set cannot be checked, that card receives the unavailable state and moves after confirmed states.

`Use this route` remains on every card. It goes through the existing authenticated navigation and review flow. The supply map adds no second start action, search, filter, assignment or draft write.

## 9. Editor completion context

The existing private `Reviewed starter coverage` panel in the guide editor continues to show the routes the current draft overlaps and how many reviewed stops it covers. For each displayed route it adds the published supply state from the same server read, expressed separately from the draft's own coverage.

```text
Reviewed starter coverage
Nara route title
Your draft covers 2 of 2 reviewed stops
No eligible published guide yet
```

If a representative exists, the route row shows its status and existing public guide link. If supply is unavailable, the row says so while keeping the draft coverage count. A covered route still shows the creator's own draft count. The two facts never collapse into one score.

When the draft overlaps no reviewed starter, the existing no-match guidance stays in place and no unrelated list of every starter is added to the editor. When validated starter inventory is unavailable, the entire panel remains omitted. When only published supply is unavailable, the panel remains useful for draft coverage and explains that published status could not be checked.

The page passes a bounded, serializable server projection to the editor. Adding, removing or moving draft Places updates draft coverage locally as it does now. It does not query published supply again, send draft text and the supply read does not rerun until the next server render. The server-prepared supply reference is display data and cannot change the draft or grant publication.

The editor does not add a new wizard, automatic outline, automatic text, readiness rule or publish shortcut. The creator continues to use the existing `Before publishing` checks, content preview, attribution and explicit publication confirmation after seeing both what their draft covers and what published coverage exists.

## 10. Locality, privacy and measurement

The new server read uses only validated public starter Places and anonymous public guide reads. It sends no authenticated account cookie to the backend, adds no public endpoint and exposes no guide draft or private creator material.

The authenticated Studio response carries public guide title, handle, identity and link only when needed for display. The existing server-rendered starter shelf must not serialize reviewed Place UUIDs into client element props or keys, as it already avoids doing. The editor projection needs the validated Places for its existing local draft comparison, and the added supply status contains public guide display data only.

English and Hong Kong Chinese supply labels are localized in the existing Studio UI. Japanese and Traditional Chinese route text stays intact. No translation substitutes another route title or public guide title. Missing creator attribution, malformed status data or an unavailable guide read removes the guide reference and marks supply unavailable rather than inventing one.

This phase does not introduce an analytics event, counter, demand brief, prompt, raw search term or v2 flow. It adds no AI provider call. Existing aggregate discovery measurements do not change. Internal review of the map is product QA and does not prove demand or publication by a real creator.

## 11. Release and verification boundaries

All implementation stays on an isolated local branch. Production remains on hold, voluntary signup stays disabled, the production pilot stays closed, v2 tracking stays off, Kinnso.ai and Remix remain live, and the SEO migration stays on hold.

The first implementation task is a local database verification of the existing exact-match migration and rollback fixture on a verified owned disposable PostgreSQL target. The new Studio read depends on that function. If no verified target is available, record the runtime gap and treat connected publication readiness as blocked. Do not run the SQL against a hosted, unidentified or shared target and do not add a replacement migration to work around the missing check.

Verification must cover:

- the pure coverage classification for complete, partial, uncovered and unavailable sets, repeated route Places, extra guide stops and deterministic representative order;
- reuse of public exact-guide eligibility, including draft, future, withdrawn, unpublishing, inactive creator, missing public profile, demo, malformed version and source withdrawal exclusions;
- current-version revalidation and uncertain-candidate fail-closed behaviour;
- server-only invocation for authorized creator Studio pages, with no supply reads for anonymous visitors, travellers, unrelated routes or disabled creator capability;
- language-group sorting and recipe-order ties, global and per-route unavailable states, public guide links and unchanged `Use this route` navigation;
- English and Hong Kong Chinese labels, original-language markup, text status without colour dependence, keyboard/touch behaviour and narrow layouts;
- editor supply context, local draft-coverage updates without new network reads or draft writes, readiness and publication outcomes unchanged, and no UUID leakage added to the server-rendered shelf;
- no new public route or API, exact unchanged 415-path sitemap membership, robots, canonical, hreflang and structured data, no migration, and no tracking or hosted change.

A production promotion requires a separate decision after the running discovery wave and all connected checks. This design authorizes preparation only.

## 12. Acceptance

- An authenticated ready creator sees all validated starter editions grouped in the current language order. Each card has a confirmed or unavailable published-coverage state and keeps its original source, stop order and `Use this route` action.
- A confirmed complete guide covers every distinct reviewed stop. A confirmed partial guide covers a non-empty proper subset. Repeated reviewed Places count once and extra guide stops do not prevent coverage.
- Only eligible current published guide itineraries count. Withdrawal, unpublish, a changed current version, inactive creator, private profile, demo content, malformed stops or an uncertain read never produce a false uncovered or covered claim.
- Routes with no confirmed published coverage appear before partial, covered and unavailable routes within each language group. Ties preserve recipe order. A global supply outage preserves original order and still allows private guide creation.
- Partial and complete cards show one accurately attributed public guide link from the existing exact ranking. Uncovered cards show no guide link. Unavailable cards make no absence claim.
- The editor shows published coverage separately beside the draft's own coverage for each starter the draft overlaps. Local Place edits change only draft coverage. No new network call, draft edit, readiness rule or publication action is introduced.
- The UI remains English and Hong Kong Chinese while original route, stop and guide text keeps its authored language. Text carries every status, links have specific accessible names and current responsive and touch behaviour is preserved.
- The supply reader uses only public reviewed identities and anonymous public guide reads. It stores nothing, adds no counter or provider call and exposes no private trip or draft information.
- No new public URL, API, MCP capability, JSON catalogue field or schema migration is introduced. The sitemap remains the exact 415 approved paths and robots, canonical, hreflang and structured data remain unchanged.
- No production promotion, hosted change, signup enablement, pilot activation, v2 tracking, payment, booking automation, paid scan, automatic publication or legacy-site change occurs.

## 13. Left to the builder

The builder may choose the server helper and component split, how the existing coverage projection is extended, bounded concurrency for unique Place sets, exact wording within the states above and spacing using existing Studio styles. Preserve the factual status meaning, fail-closed uncertainty, public eligibility, private-only surface, current language boundaries, existing draft handoff and unchanged publication controls.
