# Measured trip-intent loop design

**Status:** proposed
**Date:** 2026-12-14
**Scope:** Places, city pages and travel answers through Plan with Studio, saved trips, matching published guides, return visits and booking-request entry

## 1. Intent

Make the public discovery investment produce an observable traveller loop:

**Places or travel answer → Plan with Studio → saved trip → matching creator guide → return visit or actionable booking interest**

Travellers should be able to move from a useful place or answer into planning without losing context. When a trip is saved, it should become a useful hub that surfaces a small number of relevant published guides. Each stage should be measurable with consent, and the terminal actions should reveal whether the content is producing return visits and real booking requests.

The immediate goal is product learning. Search rankings, AI citations and booking revenue remain separate outcomes that require later evidence.

## 2. Current state

The implementation already contains most of the necessary primitives:

- Places and travel-answer cards are server-rendered from the public inventory.
- Plan with Studio exists at `/{locale}/workroom/plan`.
- Manual planning supports device drafts and account-backed trips.
- Account trip creation returns a confirmed trip ID and already records `trip_created`.
- Published guide cards, bookmarks, guide application and request-only booking forms exist.
- Public discovery records `plan_studio`, `start_guide`, `open_article` and `booking_entry`.
- Private daily counters track public discovery by source, surface, locale, outcome and bounded content ID.

The loop is incomplete because:

- Place and answer pages do not have a contextual Plan with Studio action.
- Plan with Studio does not receive the selected place, city or answer context.
- A saved trip does not become a recommendation surface for matching guides.
- Public actions and authenticated success events cannot be joined into one consented planning flow.
- The `return_visit` endpoint exists, but the normal trip return path does not call it.
- Operations sees isolated counters such as `plan_studio` and `trip_created`, not their progression.

## 3. Goals

1. Preserve the traveller's selected place, city or answer when opening Studio.
2. Make the saved trip the canonical planning object.
3. Recommend at most three published, attributable guides that match the trip's destination.
4. Expose a booking-request path only when a matching guide supports it.
5. Measure stage transitions by consented, pseudonymous planning flow.
6. Show Operations the funnel by source, surface, locale, content and stage.
7. Keep device-only trips useful while distinguishing them from account-saved trips.

## 4. Non-goals

- No payment, checkout or booking-provider activation.
- No automatic guide publication or automatic itinerary generation.
- No new indexable URL family.
- No change to Kinnso.ai canonical rules or the current SEO migration hold.
- No change to Remix availability.
- No raw prompts, search queries, IP addresses, email addresses or actor IDs in funnel counters.
- No creator-demand brief generation in this phase.
- No cross-device identity graph.

## 5. Anti-goals

The phase fails if any of these occur:

- A place or answer link opens a blank, generic Studio page.
- The selected answer text is sent to an AI provider without an explicit editor action.
- A saved trip displays an unrelated guide as a match.
- The same traveller action is counted several times because of retries or reloads.
- A public request counter is presented as a saved trip or booking.
- A return visit from a different device is claimed as the same journey flow.
- Device-only success and account-backed success are combined into one conversion rate.
- Enabling the funnel changes indexing, canonical URLs or legacy routing.

## 6. Approaches considered

### A. Lightweight content bridge

Add contextual Studio links and a post-save guide shelf. Reuse existing aggregate counters without joining stages.

Trade-off: fastest to ship, but it cannot answer where a saved trip came from or which guides influence return and booking actions.

### B. Measured trip-intent loop

Implement the contextual handoff, saved-trip guide matching, explicit return and booking-interest paths, and consent-safe planning-flow measurement.

Trade-off: touches public pages, Studio, trip APIs, guide matching, telemetry and Operations. It provides evidence for the next roadmap decision.

### C. Creator-demand loop

Use saved trip signals to create private creator demand briefs before strengthening the traveller path.

Trade-off: may improve supply, but the product would count demand before showing travellers a complete useful loop. Attribution would also arrive weeks after a creator publishes.

**Selected approach:** B. Approach A would leave the core question unanswered. Approach C depends on trustworthy demand data this phase creates.

## 7. Experience

### 7.1 Public entry actions

Eligible place detail pages gain a primary **Plan this trip** action. The existing guide-creation action remains available as a secondary creator action.

Eligible city pages gain a primary **Plan a trip to {city}** action.

Each eligible source-backed travel-answer card gains a compact **Plan around this question** action. The action does not claim that Studio has generated an itinerary. It opens Studio with a visible context card and a user-editable starting question.

The action URL carries only bounded context:

```text
/{accountLocale}/workroom/plan
  ?planSource=place|city|answer
  &cityId=Q[1-9][0-9]*
  &placeId=Q[1-9][0-9]*        (place only)
  &topic=[safe answer slug]     (answer only)
```

No free text, traveller identifier, analytics identifier or guide identifier appears in the URL.

### 7.2 Studio context

Plan with Studio reads the bounded query context and shows:

```text
Planning around
Sensō-ji · Tokyo

[ ] Start with this place
[ ] Change destination
```

Choosing **Start with this place** stages a short template in the existing editable question field. It does not call the model. The traveller must submit or edit the question before any AI-assisted work can occur.

The planner carries `cityId` into a newly created trip. A selected place can also seed one suggested stop, but the traveller must confirm it and may remove it before saving.

### 7.3 Saved trip hub

After a successful account trip creation, the trip page loads a **Guides for this trip** section containing at most three published guide cards.

The section has four possible states:

- `ready`: up to three matching public guides.
- `empty`: no published guide matches this destination yet.
- `partial`: some guide reads failed, with successful cards still visible.
- `unavailable`: the public guide reader cannot be reached, with a safe retry action.

Device-only trips show the same section after local save, labelled **Guides for this device trip**. They are not counted as account-saved conversions.

### 7.4 Matching

Matching uses only public trip and guide data.

Priority:

1. Exact `destinationId` match when both trip and guide have a Wikidata city ID.
2. Exact localized city-label match when the destination ID is unavailable.
3. No result when neither rule produces a match.

Every result must:

- be published at the time of the read;
- belong to an active creator with a public profile;
- pass the existing synthetic/demo and `synthetic` exclusions;
- retain the guide's original language and creator attribution;
- exclude withdrawn, future-dated or malformed rows.

Results are sorted by exact destination match, recent publication date, then stable guide ID. The UI must not substitute popular unrelated guides to fill an empty shelf.

### 7.5 Return and booking interest

Opening a matching guide uses the existing guide page, bookmark action and request-only booking panel.

The trip page records a consented return event when an account-backed trip is reopened at least 24 hours after creation. The event is tied to the same planning-flow identifier only when that identifier is still present in this browser's consented session. Cross-device returns are reported only as unattributed aggregate returns.

When a guide exposes the existing booking-request panel, the guide card can say **Check dates and request this trip**. A successfully confirmed booking request records **booking interest**. Opening the panel alone is an entry count. No payment or provider action occurs.

## 8. Measurement

### 8.1 Planning-flow identity

A planning flow is a random UUID kept in `sessionStorage`, not a database user ID. It is created only when the traveller has accepted first-party analytics consent and clicks a qualifying Plan action.

The browser holds no more than:

```text
{
  id: UUID,
  createdAt: ISO timestamp,
  source: google|bing|...|ai provider|unknown,
  surface: place|city|answer,
  locale: supported locale,
  cityId: Wikidata city ID,
  placeId: optional Wikidata place ID,
  topic: optional bounded answer slug
}
```

The raw browser context expires after seven days or when the tab session ends, whichever occurs first.

Server writers replace the raw flow UUID with a deterministic digest. Private tables never store the raw ID, actor ID, IP address or user agent.

### 8.2 Stages

| Stage | Confirmation |
|---|---|
| `plan_started` | Consented click on a qualifying public Plan action |
| `planner_opened` | Studio rendered the bounded context for that flow |
| `device_trip_saved` | Device storage completed a successful readback |
| `account_trip_saved` | Existing trip creation RPC succeeded and its receipt was read back |
| `matched_guide_opened` | A traveller opened a guide from the trip shelf |
| `matched_guide_bookmarked` | The existing bookmark RPC succeeded |
| `trip_returned` | A saved account trip was opened at least 24 hours after creation |
| `booking_interest` | The existing request-only booking RPC succeeded |

Stage events are idempotent by `(flow_digest, stage, subject_digest)`. Retries and reloads must not inflate them. Guide stages retain the public guide ID as a bounded subject so Operations can identify which guides influence outcomes. Trip stages use a digest of the trip ID and never expose the raw trip ID in the aggregate report.

### 8.3 Data model

Add one private append-only table:

```text
kinnso_internal.journey_flow_events
  flow_digest text
  stage text
  subject_digest text
  guide_id uuid nullable
  recorded_at timestamptz
  source text
  surface text
  locale text
  content text
  outcome text
  primary key (flow_digest, stage, subject_digest)
```

`flow_digest` is 64 lowercase hexadecimal characters. `content` is limited to the existing bounded city/place IDs or safe answer slug. No free text is accepted.

The server enforces allowed fields and stage transitions. The table is inaccessible to `anon`, `authenticated` and `service_role` directly. A service-role RPC performs writes. A separate Ops-only authenticated RPC returns aggregates and removes the digest from its response.

Rows expire after seven days with the existing telemetry-retention job. Seven days is sufficient to measure the first return action while matching the current consent horizon.

The replay key is `(flow_digest, stage, subject_digest)`. Opening several guides can produce several `matched_guide_opened` rows, while funnel denominators count distinct flow digests. Successful booking requests are reported both as distinct flows and as guide-level request counts.

### 8.4 Consent

This phase requires a new `v2` analytics-consent notice because it links actions across the public site and a signed-in session. Consent remains optional, lasts seven days and can be withdrawn at any time.

On acceptance, the browser stores the opaque planning flow in `localStorage` rather than `sessionStorage` so a same-browser return after 24 hours remains attributable. A per-trip local mapping expires with the same seven-day consent horizon.

On withdrawal:

- new journey-flow events stop immediately;
- local flow and tab-to-flow mappings are deleted;
- the client attempts deletion of the current flow digest through the consent route;
- server records not attributable to the current flow remain only until the seven-day retention boundary.

The release cannot start until the bilingual consent copy and privacy disclosure are approved.

### 8.5 Counting rules

Operations reports distinct flows per stage, not total event requests.

Correct language:

- “Observed planning flows.”
- “Confirmed account trips.”
- “Recorded booking requests.”
- “Consent coverage unknown.”

Incorrect language:

- “Unique users.”
- “Traffic recovered.”
- “Revenue.”
- “AI citations.”

When consent is absent, the traveller experience still works and only the existing privacy-preserving aggregate counters may be used.

The primary funnel is a `plan_started` cohort. A seven-day report includes only flows started at least seven days before the report end, so every flow had a complete chance to reach a later stage. Later 28-day reporting may show event counts, but stage-to-stage ratios remain disabled until those cohorts have had a complete 28-day lookahead.

## 9. Architecture

```mermaid
flowchart TD
  P["Place, city or answer"] --> C["Contextual Plan with Studio"]
  C --> S["Studio context card"]
  S --> T["Device or account trip"]
  T --> G["Published guide matches"]
  G --> B["Bookmark"]
  G --> R["Request-only booking panel"]
  T --> V["Return to saved trip"]
  C -. consented flow event .-> F["Journey-flow RPC"]
  T -. confirmed server success .-> F
  G -. observed interaction .-> F
  B -. confirmed server success .-> F
  R -. confirmed request .-> F
  V -. daily return event .-> F
  F --> D["Private journey-flow table"]
  D --> O["Ops funnel report"]
```

### 9.1 Server boundaries

- Public context is parsed by an allowlist and capped by length and enum values.
- The existing discovery referral writer remains responsible for anonymous aggregate counts.
- The journey-flow writer is server-only and accepts a bounded event contract.
- Studio resolves the public Wikidata QID to the approved public destination UUID before creating a trip. If no UUID resolves, Studio keeps the visible context but creates no destination-linked trip and shows no matched-guide shelf.
- Trip and bookmark APIs emit their flow stage only after the durable command succeeds.
- Booking interest is emitted only after a successful request RPC.
- Guide matching uses the anonymous public guide reader and never exposes draft data.
- No credentials or private notes leave the server for recommendation matching.

### 9.2 API additions

```text
POST /api/journey-flow
GET  /api/trips/:id/matched-guides
GET  /api/ops/discovery/trip-intent
```

`POST /api/journey-flow` accepts only the fixed event schema, same-origin requests and consented sessions.

`GET /api/trips/:id/matched-guides` authenticates the trip owner, validates the trip ID, reads the destination and returns at most three public guide cards.

`GET /api/ops/discovery/trip-intent` requires an active Ops role and returns aggregate stage counts for the selected 7/28/90-day window.

## 10. UI changes

### Public pages

- Place detail: primary Plan this trip, secondary Create a guide.
- Eligible city page: primary Plan a trip to this city.
- Eligible answer card: Plan around this question.
- No Plan action on filtered, thin, unavailable or unsupported-locale views.

### Studio

- A visible context card before the textarea.
- Clear-action to remove the destination context.
- No automatic model request.
- Destination ID carried into the manual trip draft.

### Trip

- A matching-guide shelf after the confirmed trip exists.
- Clear creator attribution and up to three results.
- Empty and failure states use the same localized layout.
- Return tracking runs once per Hong Kong calendar day after a successful trip read.

### Operations

- A compact funnel card with stage counts and stage-to-stage ratios.
- Breakdown by source, public surface, locale and city.
- Separate device-save and account-save counts.
- A consent-coverage warning when unknown.
- Direct links to the public content and matching guide.

## 11. Failure and recovery

| Failure | Required behaviour |
|---|---|
| Invalid or foreign planning context | Ignore context and open normal Studio |
| Studio server unavailable | Keep the context locally and show a retry |
| Trip save outcome unknown | Preserve original request and receipt, do not record stage |
| Guide reader unavailable | Show unavailable state, do not substitute unrelated guides |
| One guide malformed or withdrawn | Omit that card and retain valid cards |
| Flow RPC unavailable | Never fail the traveller action because measurement failed |
| Consent withdrawn | Stop new flow events and clear local flow context |
| Account changes | Clear actor-scoped UI and bind no old flow result to the new account |
| Booking request unavailable | Keep guide recommendation and explain that the request is unavailable |

## 12. Test plan

Unit and contract tests:

- context parser rejects free text, overlength values and unknown IDs;
- no Plan CTA on ineligible pages;
- matching prefers destination ID and never fills with unrelated guides;
- synthetic, future, withdrawn and inactive-creator guides are excluded;
- stage events are idempotent and reject unknown dimensions;
- no raw prompt, note, email or actor field crosses the telemetry boundary;
- account-save and device-save stages remain separate;
- browser account changes clear the active flow.

Integration tests:

- place context reaches Studio;
- answer context reaches Studio without model invocation;
- account trip save records one confirmed stage;
- retry of a lost acknowledgement does not duplicate the stage;
- bookmark and booking-request success record their stages;
- Ops cannot read through non-Ops identities;
- return event remains one per day.

Browser tests:

- `320`, `390`, `768`, `1280` layouts for place, city, Studio, trip and guide shelf;
- keyboard-only selection and removal of context;
- screen-reader labels for context and matching cards;
- empty, partial, unavailable and malformed-guide states;
- English and Hong Kong Chinese complete release paths;
- device-only trip and account trip remain visibly distinct.

Production checks:

- all existing public discovery routes still return 200;
- sitemap and robots remain byte-equivalent for URL membership;
- no unexpected noindex or canonical changes;
- source archive matches the release SHA;
- Kinnso.ai and Remix remain live.

## 13. Rollout

1. Land the context handoff and public actions behind `KINNSO_TRIP_INTENT_LOOP_ENABLED`.
2. Land matching and the flow RPC behind separate server flags.
3. Verify on a protected production candidate with fixture and released content.
4. Enable public actions first.
5. Enable account-backed stage measurement after confirming consent and retention.
6. Enable the Ops report after role and aggregate tests pass.

The seven-day Ops cohort is the first valid comparison. A 28-day cohort is not declared complete before its full lookahead.

No payments, paid scans, automatic publishing, SEO migration or legacy redirects are part of the rollout.

## 14. Success measures

The first release is successful when it can report, for a complete seven-day window:

- number of consented public planning starts;
- share reaching Studio with context preserved;
- share creating a confirmed account trip;
- share opening a matching guide;
- share bookmarking a matching guide;
- same-browser return visit rate after 24 hours;
- successful booking-request count from matching guides;
- empty-match rate by city and locale.

No target percentages are set before baseline data exists. The initial goal is complete instrumentation and an honest baseline.

## 15. Builder decisions

- `plan_studio` remains the public discovery action name.
- A new private journey-flow layer provides transition measurement.
- Device-save and account-save are separate outcomes.
- Guide matching is recommendation-only and capped at three.
- Booking interest uses the existing request-only booking path.
- Cross-device returns remain aggregate, not attributed to one flow.
- Public Wikidata QIDs resolve to destination UUIDs before trip creation.
- Guide language is never inferred. Existing unknown language remains visibly unknown.
- Creator demand reporting is deferred until this loop produces reliable destination and interest data.
