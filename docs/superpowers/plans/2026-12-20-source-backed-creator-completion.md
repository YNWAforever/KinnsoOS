# Source-Backed Creator Completion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give creators a private completion sheet that connects personal notes and references to saved guide stops and lets them review imported proposal references without changing public content or verification rules.

**Architecture:** Add a private, owner-scoped evidence sheet per owned guide, validated by shared contract code and private security-definer RPCs. Evidence links to persisted draft `walkStopId` identities. Proposal-created guides record deterministic stop identities in their immutable private import record. A new creator-editor component presents the private preparation checklist beside the existing publication and content-status checks. No public guide data, Studio binding, source count, attestation or crawl behavior changes.

**Tech Stack:** Journeys, Next.js server and client components, React, TypeScript, PostgreSQL/PostgREST, Node test runner, Playwright, local Supabase/PostgreSQL.

**Spec:** `docs/superpowers/specs/2026-12-20-source-backed-creator-completion-design.md`

## Global Constraints

- Work only in the isolated `codex/source-backed-creator-completion-design-20261220` worktree. Work from `apps/journeys` for application commands.
- Production promotion, hosted migrations, push, PR and merge remain separate decisions. Keep signup disabled, the production traveller pilot closed, v2 tracking off, Kinnso.ai and Remix live and the SEO migration on hold.
- Booking remains request-only. Payments, paid scans, automatic publication and AI provider calls stay off.
- Add no public route, sitemap path, robots rule, canonical, hreflang, structured-data change, MCP tool, agent catalogue item or analytics event. Keep the exact 415-path sitemap boundary.
- Do not change public guide payloads, `guides.source_refs`, honesty-status calculations, `DraftAttestation`, attestation/publication RPCs, Studio source documents, `studio_guide_bindings` or Studio write permits.
- Evidence remains private owner-only working material. It never enters public guide reads, adoption copies, search, MCP, notifications, analytics or error logs. It never becomes a verified claim, source count or rights attestation.
- Evidence links use only the draft's persisted `walkStopId`. Use no title, visible position or temporary client key. Evidence for a missing stop stays visible as unattached.
- Imported proposal references remain immutable and unverified. Only a reference with a validated `sourceUrl` can be reviewed, dismissed or converted into separate evidence. Never convert automatically or copy into guide sources.
- All creator text is untrusted display data. Render it as text, accept only validated HTTPS reference URLs without credentials, perform no URL fetch and open links safely in a new tab.
- Every write is explicit, authenticated, owner-scoped, optimistic and idempotent. Keep local inputs on conflict or unknown outcome and never claim success before matching readback.
- Keep `apps/journeys/scripts/source-manifest.json` and the connected SQL workflow current for every new tracked application, test or migration source file.
- Apply migrations only to a verified owned disposable database. If none exists, record the runtime gap and do not claim database-backed readiness.

## Review Focus

1. Stop identity can drift when drafts have no persisted `walkStopId` or when stops move or disappear. Tasks 1, 3 and 4 must show saved-only association targets, preserve links across moves and surface orphaned links without reassigning by title or position.
2. Imported provenance can be blurred by a convenient conversion path. Tasks 1, 2 and 4 must keep original references immutable, allow only URL-bearing references to be reviewed, preserve the derived origin and make source-count and verification outcomes unchanged.
3. A lost write response or another tab can duplicate data, overwrite a newer sheet or report false success. Task 2 must prove revision conflicts and idempotent replay at the database, and Task 4 must retry the same intent without optimistically claiming a save.
4. Private notes and rights details are sensitive creative material. Tasks 1 and 2 must reject oversized or malformed data, and Tasks 4 and 5 must keep evidence out of public responses, logs, analytics and provider requests.
5. The completion UI can accidentally become a new gate or claim. Tasks 4 and 5 must keep publication and Studio checks authoritative, mark evidence as a private creator claim and show unavailable status as unknown rather than complete.

---

### Task 1: Define evidence contracts and the private preparation model

**Files:**
- Create: `apps/journeys/lib/guide-completion/contracts.ts`
- Create: `apps/journeys/lib/guide-completion/checklist.ts`
- Test: `apps/journeys/tests/guide-completion.test.mjs`
- Modify: `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Produces:
  - `GuideEvidenceBasis = 'own' | 'licensed' | 'reference'`
  - `GuideEvidenceItem = {id:string;basis:GuideEvidenceBasis;title:string;note:string;url?:string;rightsNote?:string;stopIds:string[];importedStopIndex?:number}`
  - `GuideCompletionSheet = {revision:number;items:GuideEvidenceItem[];dismissedImportStops:number[]}`
  - `CompletionStop = {stopId:string|null;dayIndex:number;stopIndex:number;title:string;description:string;placeId:string|null}`
  - `PrivatePreparation = {stops:Array<CompletionStop & {evidenceIds:string[];importedReference?:{stopIndex:number;state:'unreviewed'|'reviewed'|'not-using';url:string}}>;unreviewedImportedStopIndexes:number[];unattachedEvidenceIds:string[];referenceOnlyItemIds:string[]}`
  - `parseCompletionSheet(value:unknown): GuideCompletionSheet | null`
  - `parseCompletionWrite(value:unknown): {expectedRevision:number;requestId:string;items:GuideEvidenceItem[];dismissedImportStops:number[]} | null`
  - `isValidEvidenceUrl(value:string): boolean`
  - `buildPrivatePreparation(input:{stops:CompletionStop[];sheet:GuideCompletionSheet;imported:{proposal:AgentDraft;stopIds:string[]}|null}): PrivatePreparation`

- [ ] **Step 1: Write the failing contract tests**

In `apps/journeys/tests/guide-completion.test.mjs`, assert that a valid sheet with all three bases round-trips through `parseCompletionSheet`. Canonical output lowercases UUIDs, trims titles/notes/rights notes, sorts and deduplicates `stopIds`, and sorts `dismissedImportStops`.

Add table-driven rejection cases for:

- more than 20 items, more than 200 stop IDs, duplicate item IDs and unknown fields;
- blank or overlong title, note, URL or rights note, measured in Unicode code points;
- non-HTTPS URL, whitespace, URL credentials, control characters and malformed UUID;
- `rightsNote` on an own note or reference, missing `rightsNote` on licensed material, and negative/non-integer/out-of-range imported indexes;
- one imported index appearing both as derived evidence and as dismissed.

Assert `parseCompletionWrite` requires a safe integer `expectedRevision >= 0` and a UUID `requestId`, and rejects extra fields.

- [ ] **Step 2: Write the failing private-preparation tests**

Use two stops with the same visible title but different persisted IDs. Assert that evidence linked to one stop appears only on that stop. Assert all of these outcomes independently:

```js
assert.equal(prep.stops[0].evidenceIds.includes(item.id), true);
assert.equal(prep.stops[1].evidenceIds.includes(item.id), false);
assert.deepEqual(prep.unattachedEvidenceIds, []);
assert.equal(prep.stops[0].importedReference?.state, 'unreviewed');
```

Change the sheet so an item records `importedStopIndex`; assert the matching original reference is `reviewed` and the original proposal still has its URL. Replace it with a dismissed index and assert `not-using`. Put a UUID in `stopIds` that is absent from current saved stops and assert its evidence ID appears in `unattachedEvidenceIds`. Give the imported record an empty `stopIds` mapping and assert the reference remains visible without claiming a current stop. A description-less stop with no attached evidence must appear as a private preparation reminder and never as a publication blocker.

- [ ] **Step 3: Run the tests and confirm they fail**

Run: `node --experimental-strip-types --test tests/guide-completion.test.mjs`

Expected: FAIL because the guide-completion modules do not exist.

- [ ] **Step 4: Implement the pure contracts and checklist**

Implement strict parsing in `contracts.ts` with the exact bounds from section 7.2 of the spec. Trim text after counting the permitted result, reject NUL and control characters, validate UUIDs, and return fresh canonical arrays. `isValidEvidenceUrl` accepts only a parseable HTTPS URL with no whitespace, credentials or surrounding space and at most 500 code points. Never call `fetch`.

Implement `buildPrivatePreparation` in `checklist.ts`. It receives current saved stop identities, current stop content, the saved evidence sheet and an optional imported proposal plus its recorded ordered stop IDs. It returns per-stop evidence IDs, the imported reference state, unattached evidence IDs, URL-bearing unreviewed references and reference-only item IDs. It never reads publication readiness or content honesty and contains no score or percentage.

Add both tracked source files to `source-manifest.json`.

- [ ] **Step 5: Run the tests and commit**

Run: `node --experimental-strip-types --test tests/guide-completion.test.mjs`

Expected: PASS.

```bash
git add apps/journeys/lib/guide-completion/contracts.ts apps/journeys/lib/guide-completion/checklist.ts apps/journeys/tests/guide-completion.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "feat: define private guide completion evidence contracts"
```

---

### Task 2: Store private completion sheets behind owner-only APIs

**Files:**
- Create: `supabase/migrations/20261220120000_guide_completion_evidence.sql`
- Create: `supabase/tests/guide_completion_evidence.sql`
- Create: `apps/journeys/lib/guide-completion/server.ts`
- Create: `apps/journeys/app/api/creator/guides/[id]/completion/route.ts`
- Test: `apps/journeys/tests/guide-completion-api.test.mjs`
- Modify: `.github/workflows/journeys.yml`
- Modify: `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Consumes: `parseCompletionWrite`, `parseCompletionSheet` and `GuideCompletionSheet`.
- Produces:
  - `GET /api/creator/guides/[id]/completion` returning `{ok:true,data:{guideId,revision,items,dismissedImportStops}}`
  - `PUT /api/creator/guides/[id]/completion` accepting `{expectedRevision,requestId,items,dismissedImportStops}` and returning the readback sheet
  - `public.get_kinnso_guide_completion(p_guide_id uuid) returns jsonb`
  - `public.save_kinnso_guide_completion(p_guide_id uuid,p_expected_revision integer,p_request_id uuid,p_items jsonb,p_dismissed_import_stops jsonb) returns jsonb`

- [ ] **Step 1: Write the failing API and rollback-fixture checks**

In `guide-completion-api.test.mjs`, assert:

- GET and PUT require an active creator route context and reject invalid UUIDs and malformed bodies before an RPC;
- a missing sheet returns revision 0 with empty arrays through GET without calling a write RPC;
- PUT passes only normalized `p_guide_id`, `p_expected_revision`, `p_request_id`, `p_items` and `p_dismissed_import_stops` to the save RPC;
- a save result must match a separate readback before the route returns success; a mismatched or failed readback is unavailable and keeps the client able to retry the same request;
- revision/idempotency conflicts map to 409, invalid input to 400, forbidden/expired access to the existing auth response and backend failure to 503 without echoing note text.

In `supabase/tests/guide_completion_evidence.sql`, begin and end with a transaction rollback. Prove:

- direct table access is denied to `anon` and `authenticated`;
- the owning active creator reads revision 0 before any write, while another user, another creator, a revoked creator and anonymous callers cannot read or save;
- an owned guide accepts a valid sheet once and increments revision exactly once;
- repeating the same request and content returns the identical receipt without another write;
- reusing that request ID with different content fails with `idempotency_conflict`;
- another request using the old expected revision fails with `revision_conflict` and preserves the newer sheet;
- invalid bounds, unknown keys, invalid URLs and imported indexes that do not refer to a URL-bearing proposal stop fail closed;
- deleting the guide removes its sheet.

- [ ] **Step 2: Run the API test and confirm it fails**

Run: `node --experimental-strip-types --test tests/guide-completion-api.test.mjs`

Expected: FAIL because the completion route and server helper do not exist.

- [ ] **Step 3: Implement the private schema, RPCs and authenticated route**

Create `kinnso_internal.guide_completion_sheets` keyed by guide with the owner, positive revision, items JSON, dismissed-import indexes and update time. Both guide and owner foreign keys cascade. Enable RLS and revoke direct privileges from all browser and service roles. Grant only the two security-definer functions to `authenticated`.

The read function derives the actor, checks the active-creator ownership of the guide and returns the empty default for revision 0 or the stored sheet. The save function repeats that check under a guide row lock, validates all nested fields and bounds, rejects imported indexes that do not point to a URL-bearing stop in the owning guide's private proposal import record, and rejects overlap between a derived item index and the dismissed list. Store the new sheet atomically. Reuse the creator idempotency-receipt pattern with a digest that includes the operation, guide, expected revision and normalized next sheet. Return the newly stored sheet.

The route uses `apiContext(request, 'creator', ...)`, a bounded body of at most 1 MiB and the shared parser. GET returns the canonical sheet. PUT calls the save RPC and then the read RPC, compares the full returned sheet, and only then replies with success. It never mutates a guide, `guides.source_refs`, Studio rows, attestation or publication state.

Add the new SQL fixture run to the connected CI workflow's existing rollback-only fixture step. Do not apply the migration to a hosted database.

- [ ] **Step 4: Run the API tests**

Run: `node --experimental-strip-types --test tests/guide-completion-api.test.mjs`

Expected: PASS. On a verified owned disposable target only, run `node apps/journeys/scripts/verify-test-target.mjs`, apply current migrations, execute `supabase/tests/guide_completion_evidence.sql` and `supabase/tests/agent_guide_proposal_import.sql` with `psql -X -v ON_ERROR_STOP=1`, and confirm both roll back. If no target exists, record the gap without changing the migration to bypass it.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261220120000_guide_completion_evidence.sql supabase/tests/guide_completion_evidence.sql apps/journeys/lib/guide-completion/server.ts apps/journeys/app/api/creator/guides/[id]/completion/route.ts apps/journeys/tests/guide-completion-api.test.mjs .github/workflows/journeys.yml apps/journeys/scripts/source-manifest.json
git commit -m "feat: store private creator completion sheets"
```

---

### Task 3: Persist deterministic stop identities for proposal imports

**Files:**
- Create: `supabase/migrations/20261220121000_guide_import_stop_identities.sql`
- Modify: `supabase/tests/agent_guide_proposal_import.sql`
- Modify: `apps/journeys/lib/agent-connect/proposal-review.ts`
- Modify: `apps/journeys/lib/agent-connect/guide-proposal.server.ts`
- Modify: `apps/journeys/app/api/creator/guide-proposals/route.ts`
- Test: `apps/journeys/tests/proposal-review.test.mjs`
- Test: `apps/journeys/tests/guide-proposal-api.test.mjs`
- Modify: `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Produces:
  - `proposalStopIds(guideId:string, stopCount:number): string[]`, returning lowercase UUIDs by replacing the last four hex characters of the lowercase guide UUID with the zero-based stop index plus one as four hex characters (`0001` through `000a`). The result is deterministic and unique within the guide without hashing or title matching.
  - `guideDraftFromProposal(draft:AgentDraft, associations:readonly ProposalPlaceChoice[], guideId:string): DraftPayload`, assigning each stop its persisted `walkStopId`.
  - `prepareGuideRequest(input, locale)` adding `p_stop_ids` to the creation RPC arguments.
  - `readGuideImport(value, guideId, actorId)` returning `stopIds: string[]`; legacy records without stored identities return `[]`.

- [ ] **Step 1: Write failing mapping and API tests**

In `proposal-review.test.mjs`, assert that `proposalStopIds(guideId, 3)` returns three lowercase UUID strings, is stable for repeated calls with the same guide and index, differs across guide IDs, and never duplicates within a guide. Assert `guideDraftFromProposal` places those exact IDs on stops in proposal order and rejects a mismatch between supplied stop IDs and stop count. Keep duplicate stop titles and both Place identities unchanged.

In `guide-proposal-api.test.mjs`, assert that the first creation call sends both `p_payload` containing the ordered stop identities and the matching `p_stop_ids`. Assert that replay resolution receives the same deterministic IDs, so a lost response followed by the same `guideId` and request does not produce different identities. Assert that the GET import read returns `stopIds` for a new record and an empty array for a legacy record with no stored identities.

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `node --experimental-strip-types --test tests/proposal-review.test.mjs tests/guide-proposal-api.test.mjs`

Expected: FAIL because proposal drafts have no deterministic persisted stop IDs.

- [ ] **Step 3: Implement the additive mapping and migration**

Add `stop_ids jsonb not null default '[]'::jsonb` to `kinnso_internal.agent_guide_imports`, preserving existing rows with an empty list. Update the private proposal payload builder and creation/receipt functions in an additive migration so they accept an ordered UUID list, require one unique lowercase UUID per proposal stop, embed each as that stop's `walkStopId`, and store the same array on the import record. Keep the immutable proposal text and existing association shape unchanged. The SQL computation must agree with the server-generated deterministic IDs.

Update `prepareGuideRequest` to generate the IDs from `input.guideId` and the proposal stop count. Pass `p_stop_ids` to both receipt resolution and creation. Update `readGuideImport` and `get_kinnso_agent_guide_import` to return the stored list. Empty legacy lists remain valid and mean no recorded current-stop match. Do not derive IDs from stop titles, Place IDs, array positions at read time or client-generated random values.

Extend `agent_guide_proposal_import.sql` to assert stored IDs equal the payload `walkStopId` sequence, replay returns them unchanged, mismatched IDs fail, legacy empty IDs remain readable and the original proposal/association values are not rewritten.

- [ ] **Step 4: Run the focused tests**

Run: `node --experimental-strip-types --test tests/proposal-review.test.mjs tests/guide-proposal-api.test.mjs`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261220121000_guide_import_stop_identities.sql supabase/tests/agent_guide_proposal_import.sql apps/journeys/lib/agent-connect/proposal-review.ts apps/journeys/lib/agent-connect/guide-proposal.server.ts apps/journeys/app/api/creator/guide-proposals/route.ts apps/journeys/tests/proposal-review.test.mjs apps/journeys/tests/guide-proposal-api.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "feat: persist stop identities on proposal guide imports"
```

---

### Task 4: Add the private completion workspace to the creator editor

**Files:**
- Create: `apps/journeys/lib/guide-completion/client.ts`
- Create: `apps/journeys/app/travel/GuideCompletion.tsx`
- Create: `apps/journeys/app/travel/EvidenceItemForm.tsx`
- Modify: `apps/journeys/app/travel/CreatorWorkspace.tsx`
- Create: `apps/journeys/tests/guide-completion-ui.test.mjs`
- Modify: `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Consumes: `GuideCompletionSheet`, `buildPrivatePreparation`, `parseCompletionSheet`, `readGuideImport`, existing `CreatorContentStatus`, `DraftAttestation`, `publicationReadiness`, current editor payload and confirmed draft stop identities.
- Produces: `GuideCompletion` props containing `guideId`, `actorId`, current saved stop identities, current payload, `revision`, `dirty`, existing readiness result and current guide status. It owns only the private completion reads and writes and receives the existing `CreatorContentStatus` element as its verification section.

- [ ] **Step 1: Write failing UI and recovery tests**

In `guide-completion-ui.test.mjs`, mount the component with an isolated fetch and DOM harness. Assert:

- loading sends only owner GETs for `/completion` and the proposal import; opening a stop, form or imported reference triggers no write or external URL request;
- an absent evidence sheet renders revision 0, and a malformed/unavailable response shows an unknown state with retry rather than an empty claim;
- adding an own note, licensed material and reference-only item produce the strict PUT body with the expected canonical stop IDs; licensed material requires a rights note and reference-only content never appears as reusable evidence;
- a new or unconfirmed save shows pending and keeps the form input; retry reuses the exact request ID and expected revision; a 409 conflict retains local input and offers reload rather than overwriting the sheet;
- removing an item, attaching or detaching a stop and dismissing or undoing an imported reference each update only the sheet after matching server readback;
- an existing saved stop without a persisted ID is omitted from association checkboxes with a save-draft-first explanation, while guide-level evidence remains available;
- account invalidation, component unmount and a closing dirty form discard or confirm local input as specified, and stale responses cannot update the new account or guide;
- English and Hong Kong Chinese labels, keyboard operation, live status/alert text, text escaping for script-like titles, safe link attributes, focus links and long mixed-language content are present.

- [ ] **Step 2: Run the UI tests and confirm they fail**

Run: `node --experimental-strip-types --test tests/guide-completion-ui.test.mjs`

Expected: FAIL because the guide completion component and client do not exist.

- [ ] **Step 3: Implement the client, evidence form and completion component**

`client.ts` performs same-origin owner GET/PUT calls with `cache:'no-store'`, no external requests and strict response validation. It exposes the parsed sheet and does not retry writes automatically with a new request ID.

`EvidenceItemForm.tsx` contains the bounded fields, basis selection, conditional rights note, optional URL, saved-stop checkboxes and read-only imported origin when present. It validates locally with the exact shared contract, preserves input after a failed/unconfirmed write, confirms before closing a dirty form and shows pending/unavailable/conflict states. It does not insert any note into guide descriptions or sources.

`GuideCompletion.tsx` loads the private sheet only for an owned persisted guide. It renders:

1. the existing publication requirements summarized from the editor readiness and current/saved state, with anchors to the existing fields and an explicit statement that the existing publish confirmation remains authoritative;
2. the existing `CreatorContentStatus` element unchanged as the complete verification-facts group;
3. its private preparation list from `buildPrivatePreparation`, with per-stop descriptions, Place state, attached evidence details, URL-bearing imported reference states, unreviewed references, unattached links and reference-only reminders.

Render immutable imported proposal details from the existing import record and `stopIds` mapping. URL-bearing stops offer **Create private evidence** and **Not using** actions. A created item records `importedStopIndex`; a dismissal records the index after confirmation. Undo reverses only that creator decision. If `stopIds` is empty or the ID is not current, show the reference without claiming a current stop attachment. All evidence titles/notes/rights notes are rendered as React text. URLs are links only after the shared HTTPS validator and always use `target="_blank"` with `rel="noopener noreferrer"`.

Creating evidence from a previously dismissed reference removes that index from `dismissedImportStops` in the same intended sheet so the parser's no-overlap rule is preserved. A dismissed reference cannot coexist with an evidence item carrying its index.

Add client state for the loaded sheet, an active request ID/intended next sheet and a stale-response generation guard. Only replace displayed saved state after the route returns matching canonical readback. When a response is lost, keep the same request and next payload for retry. On conflict, keep form data and reload the sheet only on explicit action. On account change, clear private state and pending intent. A guide save does not automatically write evidence; an evidence save does not change the draft.

In `CreatorWorkspace.tsx`, track the last confirmed server-read draft payload and its persisted `walkStopId` values. Pass the current payload for display, the confirmed stop identities for association targets, and a saved/unsaved flag. Mount the new component for an existing owned guide in place of the standalone imported-reference disclosure, while retaining the existing `Sources`, attestation, preview, publish, unpublish and discarding controls. Do not show the panel for a brand-new unsaved guide; show the existing editor instructions to save a draft first.

- [ ] **Step 4: Run the UI, editor and honesty tests**

Run: `node --experimental-strip-types --test tests/guide-completion-ui.test.mjs tests/creator-editor.test.mjs tests/draft-attestation.test.mjs tests/content-honesty.test.mjs`

Expected: PASS. Existing source editing, attribution, publication confirmation and Studio tests retain their outcomes.

- [ ] **Step 5: Commit**

```bash
git add apps/journeys/lib/guide-completion/client.ts apps/journeys/app/travel/GuideCompletion.tsx apps/journeys/app/travel/EvidenceItemForm.tsx apps/journeys/app/travel/CreatorWorkspace.tsx apps/journeys/tests/guide-completion-ui.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "feat: add private source-backed guide completion to the editor"
```

---

### Task 5: Verify the complete creator path and unchanged boundaries

**Files:**
- Create: `apps/journeys/tests/e2e/guide-completion.spec.ts`
- Modify: `apps/journeys/scripts/source-manifest.json` if not already registered
- Test: existing suite commands listed below

**Interfaces:**
- Consumes: all previous task interfaces.
- Produces: local browser evidence for the creator workflow, SQL rollback evidence when a verified target is available and an explicit record of any unavailable runtime checks.

- [ ] **Step 1: Write the browser acceptance case**

Use the repository's connected Playwright setup or, when a real verified database is unavailable, an isolated same-origin fixture with the real React components. The spec must prove in English and Hong Kong Chinese:

- an active creator opens an owned saved guide and sees the private completion section plus the unchanged existing content-status, source and publication controls;
- an own note, a licensed note with rights text and a reference-only link save and reload, show the expected basis and stop attachments as text, and never appear in a public guide response;
- moving, retitling, day-transferring and deleting a stop changes only which saved stop identity an evidence item resolves to; duplicate titles do not cross-link and an orphan remains visible;
- an imported URL-bearing reference changes from unreviewed to reviewed when separate evidence is created and back when it is removed; dismissal and undo work; the original reference stays present and unverified; stops without an imported URL have no review action;
- a delayed or lost save does not claim success; retry uses the same request identity; a concurrent change from another tab causes a conflict with local input preserved;
- the existing publish confirmation and Studio-bound guide path remain unchanged; evidence cannot make a draft attested or raise source/verified counts by itself;
- keyboard focus, accessible names, text status, 375px layout, long content and HTML-like text remain safe and usable.

Do not create production accounts, external links or provider requests. Keep any runtime fixtures disposable and local.

- [ ] **Step 2: Run the browser spec**

Run: `npx playwright test tests/e2e/guide-completion.spec.ts`

Expected: PASS under the available approved local browser setup. If the pinned browser is unavailable, use installed Chrome only through an isolated ignored config and record that exact limitation. Do not claim connected browser readiness from an isolated fixture alone.

- [ ] **Step 3: Run the complete local and boundary checks**

From `apps/journeys` run:

```bash
npm test
npm run typecheck
npm run build
node --experimental-strip-types --test tests/sitemap-discovery.test.mjs tests/discovery-index.test.mjs tests/seo-migration.test.mjs tests/canonical.test.mjs
```

Also run the existing focused agent, creator-source, content-honesty, draft-attestation, guide-publication and Studio guard suites. Confirm the published guide payload and public honesty reads contain none of the evidence fields. Confirm the sitemap remains exactly 415 unique paths, robots rules are unchanged, and no canonical, hreflang, public API, catalogue, MCP or analytics source changed.

On a verified owned disposable database, execute `supabase/tests/agent_guide_proposal_import.sql`, `supabase/tests/guide_completion_evidence.sql` and the existing content-honesty/publication fixtures with `psql -X -v ON_ERROR_STOP=1`. If no target is configured, record the missing target and leave database-backed readiness unconfirmed.

- [ ] **Step 4: Commit**

```bash
git add apps/journeys/tests/e2e/guide-completion.spec.ts apps/journeys/scripts/source-manifest.json
git commit -m "test: verify private source-backed guide completion"
```

## Execution boundary

This plan authorizes local implementation only after a separate execution decision. It does not authorize push, pull request, merge, hosted migration, production promotion, signup enablement, pilot activation, v2 tracking, payment, booking automation, paid scan, automatic publication or legacy-site change.
