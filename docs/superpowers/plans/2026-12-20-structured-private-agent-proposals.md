# Structured Private Agent Proposals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep a reviewed agent trip or guide proposal structured through human review and into a private guest trip or a new private creator draft.

**Architecture:** Keep `AgentDraft` version 1 unchanged. Replace the plain-text review handoff with a typed in-memory review that can attach only reviewer-confirmed public Places. A trip continues into the existing guest planner and saves only after device consent. A guide is created only by an authenticated active creator through one atomic database function that also stores a private import record. Assistant reference URLs stay private and unverified.

**Tech Stack:** Journeys, Next.js server and client components, React, TypeScript, PostgreSQL/PostgREST, Node test runner, Playwright, local Supabase/PostgreSQL.

**Spec:** `docs/superpowers/specs/2026-12-20-structured-private-agent-proposals-design.md`

## Global Constraints

- Work only in the isolated `codex/structured-agent-proposal-review-design-20261220` worktree. Work from `apps/journeys` for application commands.
- Production promotion, hosted migrations, push, PR and merge remain separate decisions. Keep signup disabled, the production traveller pilot closed, v2 tracking off, Kinnso.ai and Remix live and the SEO migration on hold.
- Booking remains request-only. Payments, paid scans, automatic publication and AI provider calls stay off.
- Do not change `AgentDraft` version 1 fields, limits, source URL rules, MCP tools, JSON catalogue results, skill write expectations or inbox key scope.
- Add no indexable public page, sitemap URL, robots rule, canonical, hreflang value or structured-data claim. Keep the exact 415-path sitemap boundary.
- The only new server routes are authenticated creator routes. They are not public catalogue APIs and must not appear in public guide reads.
- Proposal text is untrusted data. Render it as text. Never fetch a proposal `sourceUrl`, treat it as Studio evidence, or infer a Place from a name, city or similarity.
- Unsaved review state stays in the current tab's memory. Do not put proposal text, notes, Place choices or review state in a URL, history entry, cookie or web storage.
- A guide proposal keeps the existing signed-in active-creator gate before structured preview. Sign-in does not preserve an unsaved local file or review.
- Saved proposal metadata records only a generic `assistant-proposal` origin. It asserts no ingestion channel, receipt identity, connection identity or assistant identity.
- Guest trip saving stays local and requires the existing device warning, consent checkbox and explicit save. Creator creation is the first guide-path write and must be atomic and idempotent.
- Keep `apps/journeys/scripts/source-manifest.json` current for every new tracked application or test source file. Keep credentials, target identities and private evidence out of Git.

## Review Focus

1. Opening, searching or continuing a proposal must write no device draft, guide draft or import record. Tasks 2 and 3 pin the no-write boundary, and Task 5 checks the browser path.
2. Duplicate stop names must keep independent Place associations, and changing the proposal or a Place choice must clear review confirmation. Tasks 1 and 2 pin index-based associations and digest changes.
3. A Place lookup outage, inactive candidate or unconfirmed typed name must never become a linked `placeId`. Tasks 2 and 4 pin fail-closed confirmation and server revalidation.
4. Account import must keep copying supported trip fields while omitting proposal metadata, reference URLs and Place identifiers. Task 1 pins that omission and malformed-metadata restore.
5. Public guide reads, anonymous responses and ordinary guide saves must never expose or create the private import record. Task 4 pins owner isolation, ordinary-save exclusion and public-read exclusion.

---

### Task 1: Map a reviewed proposal into private trip and guide shapes

**Files:**
- Create: `apps/journeys/lib/agent-connect/proposal-review.ts`
- Modify: `apps/journeys/lib/trips/guest-drafts.ts`
- Modify: `apps/journeys/lib/trips/import.ts`
- Modify: `apps/journeys/scripts/source-manifest.json`
- Test: `apps/journeys/tests/proposal-review.test.mjs`
- Test: `apps/journeys/tests/guest-draft.test.mjs`

**Interfaces:**
- Consumes: `parseAgentDraft`, `AgentDraft`, `GuestTrip`, `prepareManualTripDraft` identity rules, `previewLocalImport`.
- Produces:
  - `ProposalPlaceChoice = {stopIndex:number; placeId:string; title:string; city:string; country:string; cityId:string}`
  - `ProposalReview = {draft:AgentDraft; associations:ProposalPlaceChoice[]; revision:number}`
  - `proposalReviewDigest(review:{draft:AgentDraft; associations:readonly ProposalPlaceChoice[]}): string`
  - `guestTripFromProposal(draft:AgentDraft, associations:readonly ProposalPlaceChoice[], identity:{id:string; ownerId:string}, locale:'en'|'zh-HK', fallbackTimezone:string): GuestTrip`
  - `guideDraftFromProposal(draft:AgentDraft, associations:readonly ProposalPlaceChoice[]): DraftPayload`
  - `GuestTrip.proposal?: {origin:'assistant-proposal'; summary:string; city:string}`
  - `GuestTrip` stop field `proposalSourceUrl?: string`

- [ ] **Step 1: Write the failing mapping tests**

In `apps/journeys/tests/proposal-review.test.mjs`, assert all of the following for one trip draft and one guide draft that share duplicate stop names, Unicode text, a missing `sourceUrl` and one exact validated URL:

```js
assert.equal(trip.days.length, 1);
assert.deepEqual(trip.days[0].stops.map(stop => stop.title), ['Same', 'Same']);
assert.deepEqual(trip.days[0].stops.map(stop => stop.travellerNote), ['First note', 'Second note']);
assert.equal(trip.days[0].stops[0].proposalSourceUrl, sourceUrl);
assert.equal(trip.days[0].stops[1].proposalSourceUrl, undefined);
assert.equal(trip.proposal.origin, 'assistant-proposal');
assert.equal(trip.proposal.summary, draft.summary);
assert.equal(trip.startDate, null);
assert.equal(trip.days[0].stops[0].startMinuteOfDay, null);
assert.equal(guide.content.days[0].stops[1].description, 'Second note');
assert.equal(guide.content.days[0].stops[0].placeId, placeId);
assert.equal(guide.content.days[0].stops[1].placeId, null);
assert.equal(guide.summary, draft.summary);
assert.equal(guide.city, draft.city);
```

Also assert that proposal city text does not choose the timezone, that two confirmed Places in one reviewed city may supply that city's timezone, and that changing one association changes `proposalReviewDigest` while leaving the other stop's association intact.

- [ ] **Step 2: Run the mapping tests and confirm they fail**

Run: `node --experimental-strip-types --test tests/proposal-review.test.mjs`

Expected: FAIL because `proposal-review.ts` does not exist.

- [ ] **Step 3: Implement the mapping helpers and device metadata validation**

Implement the interfaces in `proposal-review.ts`. Use the parsed `AgentDraft` only. Key associations by `stopIndex`, reject duplicate or out-of-range indexes, and never match associations by stop name. Build one provisional day. Leave dates, times and durations unset. Put each stop note on that stop. Store the generic origin and summary on the trip. Use the existing localized day title for the account language.

Extend `restorableDeviceDrafts` so valid proposal metadata and `proposalSourceUrl` survive restore, while malformed or oversized metadata is dropped without dropping an otherwise valid trip. Keep `previewLocalImport` omitting `proposal`, `proposalSourceUrl` and `placeId`.

- [ ] **Step 4: Run the mapping and guest-draft tests**

Run: `node --experimental-strip-types --test tests/proposal-review.test.mjs tests/guest-draft.test.mjs`

Expected: PASS. The existing guest import case still treats source credit as unverified and copies no Place identifier.

- [ ] **Step 5: Commit**

```bash
git add apps/journeys/lib/agent-connect/proposal-review.ts apps/journeys/lib/trips/guest-drafts.ts apps/journeys/lib/trips/import.ts apps/journeys/scripts/source-manifest.json apps/journeys/tests/proposal-review.test.mjs apps/journeys/tests/guest-draft.test.mjs
git commit -m "feat: map reviewed agent proposals into private drafts"
```

---

### Task 2: Replace the plain-text review with structured review and explicit Place choices

**Files:**
- Create: `apps/journeys/app/[locale]/connect-ai/ProposalReview.tsx`
- Create: `apps/journeys/app/[locale]/connect-ai/PlaceChoice.tsx`
- Modify: `apps/journeys/app/[locale]/connect-ai/Review.tsx`
- Modify: `apps/journeys/app/[locale]/connect-ai/ConnectAI.tsx`
- Modify: `apps/journeys/app/[locale]/connect-ai/Delivery.tsx`
- Modify: `apps/journeys/app/[locale]/connect-ai/preview.ts`
- Modify: `apps/journeys/app/[locale]/connect-ai/connect.module.css`
- Modify: `apps/journeys/scripts/source-manifest.json`
- Test: `apps/journeys/tests/connect-ai.test.mjs`
- Test: `apps/journeys/tests/e2e/home-redesign.spec.ts`

**Interfaces:**
- Consumes: `ProposalReview`, `proposalReviewDigest`, existing `parseImport`, session verification, and `GET /api/places`.
- Produces: structured review UI and a confirmed trip review object. Task 3 wires the memory handoff, and Task 4 wires guide creation. `previewDraft` may remain for non-review callers, but Connect your AI review must not render its flattened text.

- [ ] **Step 1: Write the failing review tests**

Update `connect-ai.test.mjs` so a validated trip and guide produce a review model with separate title, city, summary and stop cards. Assert that the rendered review text is not the old flattened `previewDraft` block, that a reference link keeps the exact validated URL, and that the link label identifies an unverified assistant reference.

Add a Place-choice test that:

```js
assert.equal(requests.length, 0); // opening the proposal sends no Places request
// after the reviewer explicitly searches
assert.equal(requests[0].includes('/api/places?'), true);
assert.equal(requests[0].includes('note'), false);
assert.equal(review.associations.length, 0); // unavailable or unconfirmed result
```

Assert that two stops named `Same` can hold different associations, removing one association leaves both stop notes unchanged, and changing the proposal clears associations and confirmation.

Update the home redesign Connect AI case so the example preview still shows the proposal title, now as structured content rather than a `<pre>` text block.

- [ ] **Step 2: Run the review tests and confirm they fail**

Run: `node --experimental-strip-types --test tests/connect-ai.test.mjs`

Expected: FAIL because the structured review model and Place-choice behavior are absent.

- [ ] **Step 3: Implement structured review and explicit Place lookup**

Render proposal fields as text with neutral isolating markup. Do not interpret Markdown or fetch reference pages. Open reference links in a new tab with `rel="noopener noreferrer"`.

Each stop starts unlinked. The Place control searches only after the reviewer types a query or explicitly chooses the stop text as the query. Use `GET /api/places` with the current account language, `q` for search and `id` for exact confirmation. Show only returned active candidates. Accept an association only after exact confirmation succeeds. An unavailable search leaves the stop unlinked and allows retry or continuation.

Keep the existing guide gate: a signed-out visitor or non-creator cannot enter guide review. A trip review offers **Continue to trip planner** for a guest or signed-in person and writes nothing. Confirmation is bound to the current digest and clears when the proposal or associations change.

- [ ] **Step 4: Run the focused review tests**

Run: `node --experimental-strip-types --test tests/connect-ai.test.mjs`

Expected: PASS. Existing invalid JSON, size and creator-denial cases still fail closed.

- [ ] **Step 5: Commit**

```bash
git add apps/journeys/app/[locale]/connect-ai apps/journeys/scripts/source-manifest.json apps/journeys/tests/connect-ai.test.mjs apps/journeys/tests/e2e/home-redesign.spec.ts
git commit -m "feat: review agent proposals as structured private drafts"
```

---

### Task 3: Carry a confirmed trip proposal into the guest planner

**Files:**
- Create: `apps/journeys/lib/agent-connect/proposal-handoff.ts`
- Modify: `apps/journeys/app/[locale]/connect-ai/ProposalReview.tsx`
- Modify: `apps/journeys/app/[locale]/[[...route]]/page.tsx`
- Modify: `apps/journeys/app/travel/Workbench.tsx`
- Modify: `apps/journeys/app/workroom/TripDraftHandoff.tsx`
- Modify: `apps/journeys/app/travel/GuestPlanner.tsx`
- Modify: `apps/journeys/lib/trips/device-trip-editor.ts`
- Modify: `apps/journeys/scripts/source-manifest.json`
- Test: `apps/journeys/tests/proposal-handoff.test.mjs`
- Test: `apps/journeys/tests/device-trip-editor.test.mjs`
- Test: `apps/journeys/tests/guest-planner.test.mjs`

**Interfaces:**
- Consumes: `ProposalReview`, `guestTripFromProposal`, `saveGuestTrip`, `readGuestTrips`, `tripGuideMatchPlaceIds`.
- Produces:
  - `stageProposalHandoff(review:ProposalReview, scope:{actorId:string|null; kind:'trip'}): void`
  - `consumeProposalHandoff(scope:{actorId:string|null; kind:'trip'}): ProposalReview | null`
  - `clearProposalHandoff(): void`
  - `retainProposalHandoffForRoute(path:string, actorId:string|null): void`

- [ ] **Step 1: Write the failing handoff and planner tests**

Assert that staging a trip review stores nothing in `location`, `history`, cookies, `localStorage`, `sessionStorage` or IndexedDB. Assert that consuming the handoff returns the same stop order, notes, reference URLs and associations, and that a second consume returns null.

Assert that moving or reordering a stop carries `placeId` and `proposalSourceUrl` with that stop, and that removing a Place removes it from `tripGuideMatchPlaceIds`.

Assert that the first proposal save in the trip handoff is refused until the existing device consent checkbox is checked, and that a successful save reads back the same notes, references and Place identifiers.

- [ ] **Step 2: Run the handoff tests and confirm they fail**

Run: `node --experimental-strip-types --test tests/proposal-handoff.test.mjs tests/device-trip-editor.test.mjs`

Expected: FAIL because the proposal handoff and per-stop proposal fields are not preserved.

- [ ] **Step 3: Implement the memory handoff and unsaved planner prefill**

Keep the proposal handoff separate from `stageGuestQuestion`. Scope it to the trip kind, current tab and guest or account identity. Clear it on account change, hard refresh and navigation away from Connect your AI or `workroom/plan`.

When `workroom/plan` consumes a trip handoff, open the existing trip handoff with the mapped unsaved trip. Show the imported summary and unverified references. Do not claim the trip is saved. Require that surface's existing device warning, consent checkbox and explicit save before `saveGuestTrip`. After a confirmed save, reopen through the existing saved-device editor and show that the trip came from an imported assistant proposal.

If the handoff is missing after refresh, show a plain instruction to reopen the proposal from Connect your AI or the private inbox. Do not reconstruct it from the URL.

- [ ] **Step 4: Run the planner tests**

Run: `node --experimental-strip-types --test tests/proposal-handoff.test.mjs tests/device-trip-editor.test.mjs tests/guest-planner.test.mjs tests/guest-draft.test.mjs`

Expected: PASS. Existing manual trip editing, account-change clearing and import omission still hold.

- [ ] **Step 5: Commit**

```bash
git add apps/journeys/lib/agent-connect/proposal-handoff.ts apps/journeys/app/[locale]/connect-ai/ProposalReview.tsx apps/journeys/app/[locale]/[[...route]]/page.tsx apps/journeys/app/travel/Workbench.tsx apps/journeys/app/workroom/TripDraftHandoff.tsx apps/journeys/app/travel/GuestPlanner.tsx apps/journeys/lib/trips/device-trip-editor.ts apps/journeys/scripts/source-manifest.json apps/journeys/tests/proposal-handoff.test.mjs apps/journeys/tests/device-trip-editor.test.mjs apps/journeys/tests/guest-planner.test.mjs
git commit -m "feat: open reviewed trip proposals in the guest planner"
```

---

### Task 4: Create one private creator draft with a private import record

**Files:**
- Create: `supabase/migrations/20261220090000_agent_guide_proposal_import.sql`
- Create: `supabase/tests/agent_guide_proposal_import.sql`
- Create: `apps/journeys/app/api/creator/guide-proposals/route.ts`
- Create: `apps/journeys/app/api/creator/guides/[id]/proposal-import/route.ts`
- Create: `apps/journeys/lib/agent-connect/guide-proposal.server.ts`
- Modify: `apps/journeys/app/[locale]/connect-ai/ProposalReview.tsx`
- Modify: `apps/journeys/app/travel/CreatorWorkspace.tsx`
- Modify: `apps/journeys/scripts/source-manifest.json`
- Modify: `.github/workflows/journeys.yml`
- Test: `apps/journeys/tests/guide-proposal-api.test.mjs`

**Interfaces:**
- Consumes: `parseAgentDraft`, `guideDraftFromProposal`, `searchWorldPlaces`, `apiContext`, `save_kinnso_guide_draft`.
- Produces:
  - `POST /api/creator/guide-proposals` with body `{requestId, guideId, draft, associations}`
  - `GET /api/creator/guides/[id]/proposal-import`
  - `public.create_kinnso_agent_guide_draft(p_guide_id uuid, p_request_id uuid, p_payload jsonb, p_proposal jsonb, p_associations jsonb)`
  - `public.get_kinnso_agent_guide_import(p_guide_id uuid)`

- [ ] **Step 1: Write the failing API and SQL fixture checks**

In `guide-proposal-api.test.mjs`, assert that a signed-out request, a non-creator and a lost session cannot create a draft. Assert that an active creator request revalidates every supplied Place identifier, rejects an inactive or unknown identifier, and on success returns the same guide for a repeated `requestId`.

Write `supabase/tests/agent_guide_proposal_import.sql` as a rollback-only fixture that proves:

- an active creator can create one draft and one import record in one call;
- a repeated request returns the same result;
- a changed payload with the same request identity conflicts;
- another account cannot read the import;
- an ordinary `save_kinnso_guide_draft` creates no import record;
- public guide readers do not expose the import;
- discarding a never-published draft or deleting the owner removes the import.

- [ ] **Step 2: Run the API test and confirm it fails**

Run: `node --experimental-strip-types --test tests/guide-proposal-api.test.mjs`

Expected: FAIL because the creator proposal routes do not exist.

- [ ] **Step 3: Implement the additive migration, authenticated routes and editor disclosure**

Store the import in `kinnso_internal`, keyed by guide and owner, with a generic assistant-proposal origin, receipt time, proposal digest, normalized proposal and confirmed association snapshots. Revoke table access from public, anonymous, authenticated and service roles. Grant the two functions only to `authenticated`.

The creation function must call the existing `public.save_kinnso_guide_draft` rather than copying its validation or bypassing the Studio write guard. It creates a new guide only. It never updates an existing guide.

The POST route derives the owner from the verified session, parses the proposal again, rebuilds the guide payload on the server, and revalidates each Place with the existing public Places read. A failed Places recheck creates nothing. After success, read the draft back and open `studio/guides/{id}/edit`.

The editor loads the import only for its owner and shows an optional **Imported proposal references** disclosure. The disclosure does not change readiness, attestation, publication, unpublishing or withdrawal.

Add the rollback fixture to the connected CI SQL step beside the existing rollback-only fixtures. Do not apply the migration to a hosted database.

- [ ] **Step 4: Run the API test and, when a verified disposable target exists, the SQL fixture**

Run: `node --experimental-strip-types --test tests/guide-proposal-api.test.mjs`

Expected: PASS.

On a verified owned disposable target only, run `node apps/journeys/scripts/verify-test-target.mjs`, apply current migrations, then execute `supabase/tests/agent_guide_proposal_import.sql` with `psql -X -v ON_ERROR_STOP=1`. Expected: exit code 0 and a rolled-back fixture. If no verified target exists, record the gap and do not claim database-backed readiness. Do not use a hosted, shared or unidentified database.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261220090000_agent_guide_proposal_import.sql supabase/tests/agent_guide_proposal_import.sql apps/journeys/app/api/creator/guide-proposals/route.ts apps/journeys/app/api/creator/guides/[id]/proposal-import/route.ts apps/journeys/lib/agent-connect/guide-proposal.server.ts apps/journeys/app/[locale]/connect-ai/ProposalReview.tsx apps/journeys/app/travel/CreatorWorkspace.tsx apps/journeys/scripts/source-manifest.json .github/workflows/journeys.yml apps/journeys/tests/guide-proposal-api.test.mjs
git commit -m "feat: create private guide drafts from reviewed agent proposals"
```

---

### Task 5: Verify the human path and unchanged boundaries

**Files:**
- Create: `apps/journeys/tests/e2e/agent-proposal-review.spec.ts`
- Modify: `apps/journeys/tests/e2e/home-redesign.spec.ts`
- Modify: `apps/journeys/scripts/source-manifest.json`
- Test: existing agent inbox, MCP, guest trip, guide editor and crawl-boundary suites

**Interfaces:**
- Consumes: the structured review, guest planner handoff and creator creation path from Tasks 2 through 4.
- Produces: browser evidence for the approved acceptance path and a recorded limitation if connected runtime is unavailable.

- [ ] **Step 1: Write the failing browser acceptance cases**

Cover English and Hong Kong Chinese. For a trip proposal, assert structured stops and notes, no Places request on open, explicit Place search, continuation to the planner with no save, consent-gated device save, reload of notes and Place identifiers, and exact guide matching using those identifiers.

For a guide proposal, assert the creator gate, explicit creation of one private draft, editor readback of ordered stops and notes, owner-only import references, and unchanged publication controls.

Assert keyboard use on a narrow viewport, visible focus, and text status that does not depend on colour. Assert proposal text containing HTML or Markdown is shown as text.

- [ ] **Step 2: Run the new browser spec**

Run: `npx playwright test tests/e2e/agent-proposal-review.spec.ts`

Expected: PASS after Tasks 2 through 4. If the pinned browser is unavailable, record that limitation and continue the non-browser checks. Do not claim connected browser readiness without the run.

- [ ] **Step 3: Run the regression and boundary checks**

From `apps/journeys` run:

```bash
npm test
npm run typecheck
npm run build
```

Also run the existing sitemap and crawl checks used by this repository and confirm the approved 415-path membership, robots, canonical and hreflang results are unchanged. Confirm existing inbox, MCP and skill tests still pass and that no discovery counter or v2 tracking event was added.

Expected: the full Node suite, typecheck and production build pass. Connected browser and SQL evidence is required before any later release decision. Automated fixtures are engineering evidence only.

- [ ] **Step 4: Commit**

```bash
git add apps/journeys/tests/e2e/agent-proposal-review.spec.ts apps/journeys/tests/e2e/home-redesign.spec.ts apps/journeys/scripts/source-manifest.json
git commit -m "test: cover structured agent proposal review"
```

## Execution boundary

This plan authorizes local implementation only after a separate execution decision. It does not authorize push, pull request, merge, hosted migration, production promotion, signup enablement, pilot activation, v2 tracking, payment, booking automation, paid scan, automatic publication or legacy-site change.
