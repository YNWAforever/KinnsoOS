# Source-backed creator completion

Status: proposed for owner approval
Date: 2026-12-20
Baseline: local `main` at `8eae5419466df2c91c2eef5408877b7a10167fcb`
Selected approach: Option 1, source-backed creator completion

## 1. Intent

A creator can now start from a reviewed starter or an imported assistant proposal and get a private guide draft with ordered stops, descriptions, places and, for proposals, a private record of unverified assistant references. The editor can also check required fields, keep a guide-level source list and record a rights attestation.

Those pieces do not yet give the creator one private place to finish the work. An imported reference stays in a separate read-only disclosure. Guide sources are a flat list with no stated relationship to stops. The creator's own notes, licensed material and background references have no private home beside the draft. The completion checks report field and verification status but do not show where each stop still lacks supporting work.

This phase adds a private completion sheet to every owned creator draft. It lets a creator inspect each current stop, add their own notes or reference material, state what basis they claim for it, optionally connect it to particular stops and review imported proposal references deliberately. It also shows a plain checklist built from the existing publication and verification rules.

The sheet is private working material. It never becomes public guide content, never proves a fact or a right and never changes the existing publication, honesty or Studio security checks.

## 2. Current state

- The structured proposal flow creates a new private guide draft, with one ordered provisional day. Its immutable private import record holds the original assistant proposal and the creator-confirmed Place snapshots. The editor shows those references as unverified links.
- The creator editor already checks required guide content before publishing. `DraftAttestation` records the creator's rights statement for a saved draft revision. The existing publication path stays the authority for whether publication is allowed.
- `CreatorContentStatus` already shows a guide-level verification ladder. It distinguishes author attestation, the existing guide-level source list and operations place verification. It never treats the browser as the authority for verified status.
- The existing `Sources` editor writes guide-level entries to `guides.source_refs`. Those entries have only a title and optional HTTPS URL, are limited to 20 and feed the guide honesty projection. They do not say which stop a source supports or whether a creator used it as a background reference, original note or licensed material.
- Studio-created guides can have versioned source documents, a brief and a guarded handoff. Those sources have their own permission and write rules. They are not attached to ordinary starter, proposal or blank-editor drafts.
- No existing private surface lets a creator keep their own completion notes beside a draft. Adding them to public guide descriptions would confuse working notes with publishable copy. Putting imported assistant references into verified guide sources would also blur an important trust boundary.

## 3. Goals

- Give a creator one private completion sheet for each owned guide draft, available from the existing editor.
- Show every current draft stop with its current title and description state, linked Place state, attached private evidence and any imported proposal reference that has a recorded identity link.
- Let the creator add, edit and remove private evidence notes. State whether the creator treats the item as an own note, licensed or permitted material, or a reference only. Make clear that these are creator claims, not Kinnso verification.
- Let one evidence item attach to zero, one or several current stops without copying its text into public descriptions.
- Let a creator explicitly turn an imported proposal reference into a new evidence note or dismiss it. Keep the original import record unchanged. Never convert an imported reference automatically.
- Show a plain checklist derived from current draft content, private evidence state, imported reference state and the existing publication and verification rules.
- Keep evidence associated with a stop through editing, moving and reordering, using the draft's stable stop identity rather than its title or position.
- Preserve private evidence without silently deleting it when a stop disappears. Surface the broken association so the creator can reattach or remove it.
- Support safe retries and concurrent editor tabs. An acknowledgement or lost response never becomes an unverified success.
- Keep the existing editor, Sources editor, rights attestation, publication flow, Studio source guard, public guide schema and honest public badges intact.
- Add no AI provider call, external link fetching, analytics, tracking or new public discovery surface.

## 4. Non-goals and anti-goals

- No automatic writing, rewriting, summarising, translation or insertion of private evidence into public guide fields.
- No AI assistant, model charge, embedding, semantic scoring, summarisation or automated fact checking.
- No fetching, crawling, screenshotting or archiving of an evidence URL. A saved URL is a reference supplied by the creator and is never treated as proof that its page exists or supports a claim.
- No upload or public display of evidence files, photos or excerpts in this phase.
- No automatic promotion of an imported reference into guide sources, a verified source or an author's own claim.
- No change to the public guide payload, public guide pages, sitemap, robots, canonical or hreflang rules. The approved 415-path sitemap boundary remains unchanged.
- No change to `guides.source_refs`, `kinnso_guide_honesty`, public verification status, `DraftAttestation`, attestation RPCs or the publication RPCs.
- No change to Studio source documents, brief blocks, `studio_guide_bindings`, Studio write permits, the Studio handoff guard or their permission and licence checks.
- No new publication blocker based on private evidence coverage. The existing required checks stay authoritative. The completion checklist is guidance.
- No creator ranking, quality score, completeness percentage, demand estimate, public badge or recommendation based on evidence.
- No new public API, MCP tool, agent catalogue item, search index or analytics event.
- No production promotion, hosted migration, signup enablement, traveller pilot activation, v2 tracking, payment, booking automation, paid scan, automatic publication or legacy-site change.

## 5. Constraints and safeguards

- Every completion read and write requires an authenticated active creator who owns the guide. The database repeats that authorization. Another creator, a revoked creator, a traveller and an anonymous request cannot read or change the sheet.
- Evidence, rights notes and association lists remain in a private internal structure. No public guide version, public page, adoption copy, catalogue response, MCP tool, notification or export to another person reads them.
- All creator-entered text is untrusted display data. Render it as text. Never interpret HTML or Markdown. Only a separately validated optional HTTPS URL becomes a link, and it opens safely in a new tab.
- The completion sheet is explicit creator work. Opening the editor writes nothing. Adding, changing, dismissing or removing an item happens only after a deliberate save action.
- The server validates every read and write boundary, allowed keys, text lengths, URL form, evidence basis and association shape. Client validation improves feedback but is not authority.
- The privacy copy states that evidence notes stay private to the owner and that creators should not store other people's personal information or material they may not keep. The product does not scan the private note for policy violations.
- The existing editor's stable per-stop identity is the association key. Titles, labels and array positions are never used to guess which stop an item belongs to. A missing or stale identity link is displayed as unattached instead of moving evidence silently to a different stop.
- Imported references keep their immutable assistant origin. A creator-created evidence note derived from one records that origin separately. The original reference stays visible as an unverified suggestion even after a note is created.
- Evidence cannot satisfy the existing source-count or rights requirements merely by existing. The creator still uses the existing `Sources` editor, the normal rights attestation and the normal publication confirmation.
- Studio-bound drafts keep their existing source permissions. Adding private completion evidence neither overrides nor removes a restricted Studio source, and a Studio handoff still checks all of its original sources.
- Completion status is derived from the current editor state and saved server records. The UI must label unsaved guide edits and never claim that unsaved content or unsaved evidence is already persisted. The editor's existing leave guards remain in force.
- Evidence writes are optimistic and idempotent. Concurrent changes from another tab produce a conflict instead of silently replacing the newer sheet. A lost response is retried with the same request identity and matching content before success is shown.
- English and Hong Kong Chinese interface labels follow existing Studio patterns. User-authored text keeps its own language and direction. Status is conveyed in text as well as any styling. Controls are keyboard reachable and usable at narrow widths.

## 6. Approaches considered

### 1. Private completion sheet linked to owned guides - selected

Add a private evidence sheet owned by the creator and keyed to an existing guide. It holds creator-written evidence items, optional stop associations and explicit decisions about imported proposal references. The editor reads it alongside the current draft and presents a checklist from the existing rules.

This gives the creator a comfortable place to do the work without turning working notes into public copy or verified claims. It keeps guide deletion, authorization and retry logic simple. It needs one additive private storage boundary and owner-only API, plus a stable mapping from imported proposal stops to draft stop identities.

The trade-off is another private object to maintain. Its value comes from connecting evidence to the exact stops being authored and explicitly resolving imported references that currently have no workflow.

### 2. Extend the existing guide source list and Studio briefs

Make `guides.source_refs` richer with stop links and a basis, then let the Studio brief bind to any guide.

The source list feeds public honesty and verification counts. Adding unverified working notes or imported links to it risks changing what "verified" means. The Studio binding also activates guarded write permits and version-pinned source rules for the whole draft. Extending that machinery to every starter or proposal would be a larger change to an existing security boundary for a private writing aid.

### 3. AI-assisted completion from private notes

Let an AI provider read the private evidence and draft stop descriptions, then propose rewritten descriptions or missing checks.

This could reduce writing effort, but it introduces provider access to private creative material, cost and retention decisions, generated-text provenance and a need for secure structured suggestions before applying them. It is outside this phase and has not been requested for the creator editor.

## 7. Completion sheet

### 7.1 Ownership and lifecycle

Each guide has at most one private completion sheet. A new guide starts with no sheet or an empty default sheet at revision zero. Reading an empty sheet writes nothing. The first explicit evidence action creates the stored sheet.

The sheet belongs to the guide owner and exists while the guide exists. Deleting a never-published draft or the owner removes it with the guide. Publishing, unpublishing and withdrawal keep it private and intact. Only the owner can delete individual items through an explicit action.

The sheet is independent of Studio's source ledger. If a guide came from a guarded Studio brief, its Studio binding, source permissions and write validation remain untouched.

### 7.2 Evidence item

Each evidence item has a stable identifier, a basis chosen by the creator, a title, a private note, an optional validated HTTPS URL, optional association to current saved stop identities and optional provenance back to an imported proposal reference.

The three basis choices are deliberately distinct:

- **Own note** - the creator's own observation, explanation or written material. It can stand alone without a URL. It is the creator's declaration, not a verified fact.
- **Licensed or permitted material** - material the creator says they have permission or a licence to use. The item requires a private rights note describing that permission. The note is not legal verification and does not satisfy a Studio content grant or a publication source rule by itself.
- **Reference only** - background material the creator wants to consult or cite while writing. It does not claim author ownership or permission to reproduce it. The UI never presents it as reusable content.

Every item can attach to zero, one or multiple stops. Zero attachments keeps it available as a whole-guide note. An attached item contains the same creator-written note displayed beside each associated stop; it is not copied into the stop's public description.

The exact bounds are:

- at most 20 evidence items per guide;
- item identifier is a lowercase UUID, unique within the sheet;
- title is 1–200 Unicode code points after surrounding whitespace is trimmed;
- private note is 1–4,000 Unicode code points after trimming, so a note cannot be an accidental blank;
- optional URL is one HTTPS URL without whitespace or credentials, up to 500 code points. The server validates its form only and never fetches it;
- rights note is required only for licensed or permitted material and is 1–1,000 Unicode code points after trimming;
- item basis is exactly `own`, `licensed` or `reference`;
- an item has at most 200 distinct current or historical stop identifiers, each a lowercase UUID;
- imported-reference provenance, when present, is one nonnegative integer index into the immutable imported proposal's stops.

Unknown or duplicate object keys, extra fields, control characters in identifiers and invalid values fail closed as `INVALID`. No evidence body or URL is returned in an error.

### 7.3 Draft stop association

The link key is the draft stop's existing persisted identity, `walkStopId`, which the guide draft API already uses to preserve stop lineage. The editor uses that persisted value consistently for every stop across reorder, day moves, title changes and saves. It is never the visible title, place name, current array position or a temporary client-side key generated while displaying an older draft.

The completion panel works only with a persisted guide revision. A new guide, a just-added unsaved stop or an older saved stop whose identity exists only as an in-editor hint cannot be offered as a saved association target until a draft save records that identity in the payload. The UI asks the creator to save the draft first and retains any evidence form input in the current tab. It never writes a guessed or temporary identity to the evidence sheet.

New draft creation paths, including a guide created from a reviewed agent proposal, assign and persist one lowercase UUID `walkStopId` per stop before the guide is first available to the editor. The immutable private proposal import record stores that ordered identity list alongside the original proposal stop indexes. Older persisted drafts without stop identities may still use guide-level evidence and may select their existing Sources and completion controls. Their stop associations become available after an ordinary explicit draft save persists identities; positional hints are not promoted automatically during a read.

A saved stop keeps its evidence links when it moves, is retitled or changes Place. If it is deleted, the evidence item remains and the panel identifies that attachment as no longer matching a current stop. The creator can remove that stale link, reattach the item to another saved stop or leave it as a guide-level item. The server never deletes evidence because a stop vanished.

The UI provides no automatic reassignment by title similarity. Two stops with the same title stay independent. Re-adding a deleted stop does not inherit an old association unless the creator explicitly attaches it.

### 7.4 Imported proposal references

The immutable private import record continues to hold the original assistant text and links. It remains read-only. The completion sheet records only the creator's later decisions and evidence derived from those references.

An imported reference exists only where the original proposal stop contains a validated `sourceUrl`. A stop with only an assistant-written name and note is still shown as part of the original proposal, but it has no imported link to review, dismiss or convert. The creator can still create a private evidence note for that stop through the normal evidence form.

When a guide is created from a reviewed proposal, the private record also keeps the stable draft stop identity associated with each ordered proposal stop. This association is captured at creation, not reconstructed from titles or positions later. A record that predates this mapping remains readable: its URL-bearing references appear in the original proposal list without claiming a current stop match until the creator manually creates evidence attached to a stop.

The completion panel shows each URL-bearing imported reference as an unverified assistant suggestion. Its state is derived from saved records:

- **Unreviewed** when no derived evidence item exists and the creator has not dismissed it.
- **Reviewed into evidence** when at least one saved evidence item records that import reference as its origin. The evidence item can be own, licensed or reference only, but the original suggestion stays visibly unverified.
- **Not using** when the creator explicitly dismissed that imported reference.

Choosing **Create private evidence** opens a new item with the original URL held as read-only provenance. The creator chooses a basis, writes their own title and note, supplies a rights note when choosing licensed material, confirms or changes the current-stop attachments and saves. This creates a new item with imported provenance. It does not edit or delete the original proposal.

Dismissing a reference records `not using` after an explicit action and can be undone. If a creator later removes the evidence item derived from an imported reference, that reference returns to unreviewed unless separately dismissed. The immutable import record and all original links remain available regardless of these decisions.

References are never copied automatically into the guide-level `Sources` list, counted in source totals or treated as creator-authored text. The creator can still add a reviewed source through the existing `Sources` editor.

### 7.5 Reading and saving

One owner-only read returns the sheet's current revision, evidence items and dismissed import indexes. The ordinary guide draft read continues to supply the current stops and their stable identities. The immutable import read supplies the original references and any recorded associations. No write occurs during these reads.

The editor prepares a complete next sheet on the server from the authenticated owner's submitted fields and the current stored revision. Saving uses the existing authenticated same-origin JSON write pattern, a bounded body and strict field validation. Every mutation names the revision the creator saw and a request identity.

When the stored revision matches, the change is applied atomically and read back before the UI reports success. Repeating the same request with the same content returns the same result. Reusing the request identity with different content fails as an idempotency conflict. A stale revision fails as a conflict without overwriting the newer sheet. The browser keeps the creator's unsaved form input and offers reload; it never silently merges another tab's changes.

If the response is lost after a commit, the same request can be retried to check its receipt. Until a matching receipt and readback confirm the change, the UI says the outcome is unconfirmed. It must not optimistically display a new revision as saved.

## 8. Completion checklist

The completion panel is a private working checklist, not another verification badge. It presents facts in three clearly separated groups.

### 8.1 Publishing requirements

This group reflects the existing editor and publication rules, including required title, city, summary, authored days and stops, valid destination-walk timing when relevant, saved draft state and the existing draft rights attestation needed for publication. The existing fields are the source of truth. The checklist links to the relevant control and does not invent a new publication blocker from private evidence.

The existing server publication checks remain the final authority. A browser checklist can become stale or unavailable. Its appearance never grants publication permission.

### 8.2 Verification facts

This group reflects every fact the existing `CreatorContentStatus` already presents: whether the guide is sample content, whether a published version exists, whether its current published-version author attestation is recorded, how many existing guide-level source references it has, whether Operations recorded a place verification date, the resulting verified state and any unavailable or malformed status. It continues to use that existing server-returned status and never calculates a replacement status locally.

Evidence items do not change any of these facts. The panel tells the creator when private evidence exists but guide-level source or attestation work remains.

### 8.3 Private preparation

This group lists:

- each current saved stop with attached evidence count, linked Place state and the imported reference state when a recorded identity link exists;
- stops with no private evidence attached, as a reminder rather than an error;
- evidence items whose stop identity no longer matches a current saved stop;
- URL-bearing imported proposal references that remain unreviewed;
- evidence items that are reference only, so the creator does not mistake them for material cleared for reuse.

The group shows concrete counts and item titles. It does not calculate a percentage, quality grade or readiness score, and it never says the guide is verified because evidence exists. A creator may publish a legitimate guide without using every advisory prompt. A reference-only or orphaned item remains a visible reminder until the creator changes or removes it.

When an API is unavailable or the response is malformed, the panel shows that the relevant status could not be checked and offers retry. It does not infer "complete" from missing data.

## 9. Editor integration

The existing guide editor keeps its current fields, stop editor, preview, publication controls and `Sources` section. The completion panel is an additional private card available only for a persisted owned guide revision, inside the existing creator-authenticated shell. It uses a fixed anchor so links from checklist items move focus to the relevant editor field or evidence control.

At the top of the panel, a short explanation distinguishes private evidence from public content and guide-level sources. The creator can expand each current stop to see its current description state, linked Place summary, attached evidence notes and any recorded imported reference. The expansion is derived from the current draft in the page and does not write to it.

Adding or editing evidence opens one bounded form in place. The stop association uses labelled checkboxes for the current saved stops. The creator can edit the item title and note, choose one basis, supply a rights note when licensed, enter an optional URL and save or cancel. Cancel discards only that unsubmitted form. Remove and dismiss actions require an explicit confirmation and show the resulting saved state before success is claimed.

The imported proposal section remains visible as an immutable record, with original stop order and assistant wording. Its actions only create a new evidence item or record a dismissal in the completion sheet. Original links always keep the unverified-assistant label.

Opening the panel, selecting a stop, opening an evidence form or expanding an imported reference performs no write and no external request. The only network calls are the existing same-origin owner reads for the guide, import record, honesty facts and the new completion sheet.

The panel is available in English and Hong Kong Chinese using the existing translation pattern. Errors, focus movement and status use textual labels and live regions. Interactive controls remain keyboard reachable within a narrow mobile viewport. A user-written evidence title, note or URL is never used as HTML, a selector, a script or an unsanitized attribute.

## 10. Existing systems remain authoritative

The new sheet never writes a guide, source list, attestation or public version. The creator still changes draft text in the normal editor, saves it, records the normal draft attestation and confirms publication. Existing `Sources` entries remain the guide-level references used by content honesty. The Studio guard remains the authority for Studio-bound drafts: every save or publication still verifies the pinned brief, source rights and write permit before changing the draft or public version.

The completion panel may show an evidence item derived from a guide source, but it does not create a Studio `SourceDocument`, `BriefBlock`, publication grant or licence. A creator who needs to use a licensed Studio source must still follow the existing Studio source rule. A creator who wants a reference in the guide-level honesty count must still add it under `Sources`.

Only the guide owner's own active creator state grants access. Operations cannot read private evidence through the existing ops content views, and the owner cannot use evidence endpoints to read another guide. Admin or service credentials used internally do not widen the browser API's authorization checks.

## 11. Storage, privacy and data lifecycle

Completion sheets live in the internal private schema rather than a public guide column or table with browser table grants. Row-level security is enabled, direct access is revoked from public, anonymous, authenticated and service roles, and only narrowly granted security-definer functions can read or mutate the owner's sheet. Each function derives the actor from the authenticated request and rechecks active-creator ownership.

The server stores only the bounded fields needed for the sheet: owner and guide identity, revision, evidence items, their stop associations and dismissed import indexes. It stores no fetched page text, screenshots, automatic analysis, AI prompt, provider response or hidden score. Request ids used for idempotent retry are bounded identifiers and carry no evidence text in logs or responses.

Evidence items are deleted with the guide or when the creator explicitly removes them. Removing a current-stop association keeps the evidence item. Deleting a stop does not delete evidence automatically. A creator who wants all evidence gone can delete the evidence items directly or discard the never-published guide.

Optional URLs are shown only after HTTPS-form validation, with a visible destination and no credentials. The product sends no request to that URL during validation, rendering or saving. No evidence text, imported proposal content or rights note enters existing discovery counters, crawler telemetry, journey tracking or analytics. No customer-side analytics event is added for opening or editing the panel.

The server never logs raw evidence notes in error output. Client error messages are localized bounded categories. The completion component clears its local unsaved form on account invalidation and when the guide changes. Existing browser leave protection remains responsible for unsaved guide edits; the evidence form also warns or confirms before closing with unsaved input.

## 12. Compatibility and rollout boundary

This phase is local implementation work. It adds one private storage boundary, owner-authenticated APIs and editor components. Existing guide, Studio, attestation, source, honesty, public page, discovery, MCP, JSON catalogue, search and analytics contracts stay unchanged.

No public route, public sitemap path, robots rule, canonical, hreflang, structured data, page metadata or indexable claim is added. The sitemap stays at the exact approved 415-path membership. No new browser access to internal tables is introduced.

Production promotion remains on hold. Voluntary signup stays disabled, the production traveller pilot stays closed, v2 tracking stays off, Kinnso.ai and Remix remain live, and the SEO migration stays on hold. Payments, paid scans and automatic publication remain off. Booking stays request-only. No hosted migration is applied as part of this work.

The migration and its rollback fixture must be exercised on a verified owned disposable database before any release claim. The earlier structured-proposal creator-import migration also remains database-unverified in this environment; both checks belong in the later release evidence, and neither is bypassed by this design.

## 13. Verification

Implementation must verify the human workflow and the unchanged boundaries.

- An owner sees the completion panel in English and Hong Kong Chinese only for an owned persisted guide. Anonymous, non-owner, revoked-creator and unsaved-guide cases cannot read or write sheet data.
- Reading the panel and opening forms writes nothing. Adding, editing, removing and dismissing require an explicit action. A matching idempotent retry returns the same sheet, a reused request with different content conflicts, and a stale revision conflicts without overwriting a newer sheet.
- All evidence limits and basis rules are enforced on the client and server. Any script, HTML, Markdown, control character, non-HTTPS URL or unknown field cannot become executable content, an extra link or an accepted value. No URL is fetched.
- Own notes, licensed material, reference-only items and guide-level evidence survive save and reload. An item attaches to multiple stops and appears beside each without entering the draft description. Unattaching one stop leaves the others.
- Evidence follows a moved, retitled or day-transferred stop through the draft's stable identity. Deleting that stop leaves the item visible as unattached. Title similarity never reattaches it. A new unsaved stop is not offered as a saved association target.
- Imported proposal references display as unverified. Creating evidence records the origin and creates only a separate item. Dismissing records the decision. Removing derived evidence makes the reference unreviewed unless dismissed. The original import record and links stay unchanged and never increase the guide source count.
- Existing `Sources`, draft attestation, normal publication, Studio source permissions, Studio handoff checks, honesty status, public guide snapshots and owner/operator projections remain unchanged. Evidence never supplies a Studio grant, guide source count or rights attestation.
- The completion checklist correctly distinguishes existing publishing requirements, published verification facts and private preparation reminders. Missing evidence never masquerades as a publication denial, and an evidence item never makes a guide look verified.
- An unavailable or malformed API response shows unknown status with retry. It does not invent completion. Account invalidation clears local private input and stale writes. Unsaved evidence is not silently discarded on form close.
- The UI has visible focus, keyboard-operable controls, bounded narrow-screen layout, text-based status and no dependence on colour alone. A long title, long URL or mixed-language note does not overlap or break the page.
- Existing agent, guide editor, content honesty, Studio, publication, crawler and sitemap tests remain green. The approved 415-path sitemap and robots, canonical and hreflang outputs are unchanged.
- A rollback fixture run on a verified owned disposable database proves active-creator ownership, table and function grants, atomic revision updates, idempotent replay, conflict preservation and cascade deletion. If no verified target is available, record the runtime gap and do not claim database-backed readiness.

Connected browser and database evidence is required before any later release decision. Automated fixtures prove engineering behaviour only.

## 14. Acceptance

- A creator can open a private completion panel for an owned saved guide, see each current stop's content status, linked Place state, attached evidence and any accurately recorded imported reference, and return to the editor field or evidence form in one step.
- A creator can explicitly record an own note, licensed or permitted material, or reference-only item with a private note, an optional validated HTTPS URL, optional stop attachments and the required rights note for licensed material. The UI states that these are creator claims rather than Kinnso verification.
- Evidence attaches by stable draft stop identity. Reordering, moving or retitling a stop preserves the attachment. Deleting a stop leaves a visible unattached item instead of deleting or silently reassigning evidence.
- Imported assistant references remain immutable and unverified. A creator can deliberately create evidence from one or mark it as not used, and can undo that outcome by removing the derived item or restoring review. No imported reference is copied automatically into guide sources or shifts a guide status.
- The completion checklist states actual missing content and existing verification facts, shows private preparation gaps as advice and never overrides the existing publication or Studio checks. Evidence never appears in public copy, public guide reads, adoption copies, search, MCP or agent catalogue data.
- Guide sources, author attestation, Operations verification, Studio source restrictions, account permissions, public routes and the exact 415-path crawl boundary remain unchanged.
- All work remains local and reviewable. No production promotion, hosted migration, signup enablement, pilot activation, v2 tracking, payment, booking automation, paid scan, automatic publication or legacy-site change occurs.

## 15. Left to the builder

- Component decomposition and styling within the existing authenticated creator editor, preserving the current focus, mobile and bilingual conventions.
- The precise private schema and RPC signatures, provided every operation checks live active-creator ownership, uses optimistic revisions and idempotent receipts, validates all bounds and leaves public and Studio contracts untouched.
- Capturing and presenting the imported proposal stop identities without heuristics, including a safe no-link display for older records.
- The exact localized wording that distinguishes publishing requirements, existing verification facts and private preparation reminders.
- Focused unit, API, migration and browser cases for evidence editing, identity-preserving stop changes, imported-reference review, concurrency, privacy, accessibility and unchanged boundary behavior.
