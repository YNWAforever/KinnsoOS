# Structured private agent proposal review

- Status: proposed for owner approval
- Date: 2026-12-20
- Baseline: merged `main` at `e9ab788f10bcb25f446d723f54e45302a4b3038a`
- Selected approach: Option 1, structured private agent proposals

## 1. Intent

Journeys can already receive a private trip or guide proposal prepared by a person's own AI assistant. The owner reviews it in **Connect your AI** and can continue into Studio. That handoff currently turns the structured JSON proposal into one plain-text question. The title, city, summary, ordered stops, per-stop notes and source references stop being individual pieces of data as soon as the owner continues.

This phase keeps the structured proposal intact through human review and into the existing private planning surfaces. A traveller can review a proposed trip, optionally connect individual stops to active public Kinnso Places, continue to the guest trip planner and explicitly save a device draft. A signed-in active creator can review a proposed guide and explicitly create a new private creator draft with the same structure.

The assistant's text stays untrusted suggestion material throughout. Place connections, saving and any later publication remain human decisions. The owner can return to a saved trip or creator draft and still see its ordered content, individual notes and clearly marked proposal references.

## 2. Current state

- `AgentDraft` version 1 is already a strict, bounded structure. It contains a kind, title, city, summary and one to ten ordered stops. Each stop has a name and note and can contain one public Kinnso `sourceUrl`.
- The same validated object is accepted from a local JSON file, the signed-in private inbox and the draft-only MCP delivery path. The private delivery channel already uses owner-issued, revocable 24-hour write-only keys. Opening a link or previewing a proposal writes nothing.
- `previewDraft` turns that object into a plain-text block. The Connect your AI review component passes that text through `stageGuestQuestion` into the T1 or C1 Studio entry. The text path has an 8,000-character Studio limit even though the structured proposal contains bounded fields that fit the private planners.
- The guest **Plan my trip** surface already edits title, days, ordered stops, dates, timezones and private notes. Saving requires explicit device-storage consent. Saved device trips can use reviewed Place identifiers for exact creator-guide matching. Existing account import treats device records as untrusted and copies only its supported editable fields.
- Creator Studio can create private guide drafts with ordered days and stops, reviewed Place identifiers, descriptions and optional timing fields. Saving a draft and publishing a version are separate actions. Publication uses the existing readiness checks, creator attestation and explicit confirmation.
- The agent inbox retains the submitted JSON without flattening it. The loss occurs after the owner selects **Review draft**.

The missing piece is a structured handoff from that review into the existing planning surfaces. Flattening also prevents the interface from presenting individual stops for review or recording which public Place the owner chose to associate with a stop.

## 3. Goals

- Preserve the validated proposal structure, stop order and exact text through review and into the existing private trip planner and creator guide editor.
- Preserve every stop's note separately. Keep the proposal summary and original reference URLs attached to the saved private work.
- Let a traveller continue to the guest trip planner without signing in. Saving remains an explicit action with device-storage consent.
- Let a signed-in active creator explicitly create one new private guide draft from a proposal. Require live creator verification through the existing rules.
- Let the reviewer optionally associate each stop with an active public Kinnso Place through an explicit lookup. An association remains optional and is never inferred from a name.
- Keep assistant-supplied source URLs in a clearly labelled, unverified reference role. They do not become original creator evidence, a licence, a verified citation or publication permission.
- Make saved trips and creator drafts reopen with their useful structure. Existing guide matching uses the reviewed Place identifiers carried into the trip.
- Keep the existing English and Hong Kong Chinese interface languages while preserving proposal text in whatever language it already uses.
- Keep the current crawl boundary, public catalogue transports, discovery counters and private draft controls unchanged.

## 4. Non-goals and anti-goals

- No change to `AgentDraft` version 1 fields, limits, source URL rules, MCP tools, JSON catalogue results, skills' write expectations or inbox key scope.
- No agent-supplied Place identifier, trusted author identity, day plan, schedule, booking intent, payment request or automatic save instruction in the proposal format.
- No automatic place search from proposal text. No automatic translation, rewriting, summarising, correction or expansion of proposal text.
- No automatic saving while reviewing. Opening a proposal, searching for a Place, opening a planner or signing in writes no private draft.
- No update or merge into an existing trip or creator guide. A proposal starts a new private guest trip or a new private creator draft.
- No publication, booking, order, payment, paid scan, message, external account connection or AI provider call.
- No automatic copying of proposal text into public content. Existing publication checks and creator attestation remain authoritative for a creator's decision to publish.
- No public display of the imported proposal record, its original snapshot, creator annotations or Places chosen during review.
- No new public page, public API route, sitemap URL, robots rule, canonical, hreflang value or structured-data claim.
- No account-import redesign. The existing account import continues to treat device records as untrusted and copies its existing supported trip fields.
- No production promotion, hosted migration, signup enablement, traveller pilot activation, v2 tracking, payment activation or legacy-site change.

## 5. Constraints and safeguards

- Proposal fields are data. They are rendered as text, never interpreted as HTML, Markdown instructions, links supplied outside the existing validated `sourceUrl` field, or commands.
- The existing parser stays the authority for the v1 format and its bounds. Review uses the parsed, normalised object rather than reparsing display text.
- Stop associations belong to the reviewed proposal version and stop position. Selecting a different local file, a different inbox receipt or a replacement proposal clears earlier associations and review confirmation.
- A Place association is optional and can be removed independently of the stop text. Duplicate Places across stops are allowed because a proposal can revisit a place.
- Only the existing public Places catalogue can supply a linked identity. A typed name, city guess, map coordinate or text similarity does not create an identifier. The existing public Places read is authoritative for whether a Place is currently visible.
- Public proposal reference URLs are preserved exactly after the existing validation. They are never fetched by Journeys during review or saving, and their presence does not prove that the page exists, supports a claim or permits reuse.
- The preview and unsaved handoff stay in the current browser tab's memory. Proposal text, notes, place choices and the private review state are excluded from URLs, browser history parameters, cookies and web storage until the owner performs the explicit save for the selected product surface.
- A signed-in creator action requires a live account and active creator check through the existing server and session boundary. The browser does not grant creator status. A traveller trip save stays local and requires no account.
- The local device copy remains readable to people using the same browser. The planner keeps its existing device warning and explicit storage-consent confirmation.
- No raw proposal text, note, search term, Place choice or review event enters discovery analytics, telemetry counters or v2 journey tracking. Existing aggregate service measurements do not change.

## 6. Approaches considered

### 1. Structured review into the existing private surfaces — selected

Keep the v1 proposal format. Replace the text-only review and Studio question handoff with a structured review of each field and stop. Let the reviewer optionally choose public Places separately from the text. Carry a typed, memory-only review object into the existing guest planner or create a new private creator draft through an explicit action.

For creator drafts, keep the original assistant proposal beside the private guide draft as a private import record. The record holds reference URLs without treating them as Studio evidence or reuse permission. This preserves the useful structure and provenance without changing public guide shapes or weakening publication checks.

The trade-off is one private creator-side record and an additive database function for an atomic draft creation. It does not enlarge the agent's permissions or wire format.

### 2. Expand the agent format with Place identifiers and direct draft generation

Add agent-selected Place IDs, days and stronger save instructions to the proposal format so an assistant can produce something closer to a finished draft.

This moves review decisions into untrusted input. It requires new schema versions across JSON, SQL validation and both portable skills. It also creates more ways for an assistant to make a confident association that the person has not checked. The current v1 proposal already has enough structure for a useful human review.

### 3. Put the imported proposal into Studio's evidence and source model

Create a Studio source and brief from the imported proposal, then use the existing evidence handoff to populate the guide editor.

The existing model distinguishes a creator's own or licensed evidence from unverified material. Assistant-generated notes cannot safely become a creator's original source merely because they arrived as JSON. Labelling them as public-candidate evidence would blur that boundary. Keeping an imported proposal in a separate private record leaves source review, readiness and attestation intact.

## 7. One proposal through review and saving

### 7.1 Unchanged input contract

The existing `AgentDraft` version 1 remains the only accepted proposal shape. Local JSON, inbox delivery and draft-only MCP continue to use the same parser, limits and source URL validation. No Place ID is accepted from the assistant as a reviewed association.

The review owns a typed value containing the normalized proposal and a separate, initially empty association map keyed by stop index. It also records the current review revision. A stable digest of the proposal and the selected associations lets a pending Place lookup verify that it still belongs to the visible stop.

When a proposal changes, earlier confirmation and associations are discarded. The UI never merges new field values into an older review by stop name because duplicate stop names are valid.

### 7.2 Field mapping

Every imported field keeps a defined destination.

| Proposal field | Guest trip planner | Private creator guide |
| --- | --- | --- |
| `title` | Editable trip title | Editable guide title |
| `city` | Private source context shown with the imported overview | Editable guide city |
| `summary` | Private imported overview attached to the device draft | Editable guide summary |
| Stop order | Ordered stops in the first provisional day | Ordered stops in the first day |
| Stop `name` | Editable stop title | Editable stop title |
| Stop `note` | That stop's private note | That stop's description |
| Stop `sourceUrl` | Private reference attached to that stop | Private reference in the guide's import record |
| Reviewer's Place choice | Reviewed `placeId` on that stop | Reviewed `placeId` on that stop |
| Missing time or duration | Left unset in the planner | Left unset in the guide draft |

A proposal is one flat ordered route, so it becomes one provisional day. The owner can add days or move stops afterward through the normal editors. No planner creates a start date, time of day or duration from the proposal.

The planner may offer its destination-aware timezone default only when the reviewer has confirmed Places that resolve to one reviewed city. Text in the proposal's `city` field never chooses a timezone. Without a confirmed city, the planner uses its existing local default. A saved known timezone is never overwritten by later defaults.

### 7.3 Structured review

The plain-text preview is replaced for agent proposals with a readable summary followed by one card per stop. Each card shows the stop number, name, note, any public reference link and the separately labelled Place association. The summary shows the proposal kind, title, city and summary.

Reference links retain the underlined link affordance and open in a new tab without giving the current tab's opener access. Their label identifies them as an assistant-supplied reference that Kinnso has not verified. They keep the exact validated URL in the link target. No remote page is fetched to decorate the link with a title, image or claim.

Proposal text is displayed without Markdown interpretation or automatic language detection. Directional rendering uses neutral isolating markup so mixed-language place names and notes remain readable inside the English or Hong Kong Chinese interface. Text is never translated.

The review confirmation is tied to the current proposal and Place choices. Changing either clears the confirmation. The review's main action depends on the proposal kind and account state.

- A trip proposal offers **Continue to trip planner** to a guest or signed-in person. This action navigates and saves nothing.
- A guide proposal keeps the existing signed-in active-creator gate before its structured preview. A signed-out visitor or non-creator sees the existing sign-in or denial state and cannot enter guide review. Signing in is a full-page flow, so it does not try to preserve an unsaved local file or review through the redirect. After verification the person opens the guide proposal again. The explicit create action repeats the live session check, requires a confirmed review and performs the save described in section 10.

### 7.4 Reviewer-selected Place associations

Each stop starts without a Place association. The reviewer can open a search control and type a place name or choose to use the proposal stop text as the query. Using the stop text is an explicit action rather than a background request made while rendering the proposal.

The control searches the existing public Places read within a bounded query. Each candidate shows the catalogue's visible label, city and country. Choosing a candidate records only the reviewed public Place identity and a display snapshot returned by that successful read. The review performs an exact active-Place confirmation before accepting the choice. A typed phrase never becomes an identifier.

An owner can remove an association without changing the stop. A later search can replace it. If the public Place read is unavailable, the reviewer can retry or continue with unlinked stops. A result that was not successfully confirmed is never shown as linked or sent onward.

The association is a human decision about how this private plan relates to the public catalogue. It does not edit the Place, add a review, endorse the proposal, create a guide relationship or make the creator responsible for the assistant's text. Guide matching later uses the confirmed identifiers exactly as it uses existing reviewed trip Place identifiers.

### 7.5 Memory-only handoff

A small typed handoff for agent proposals carries the reviewed proposal and its confirmed associations between the review and the destination planner. It is separate from the generic Studio question handoff so a long-lived question cannot overwrite it and the proposal cannot accidentally reach an unrelated Studio template.

The handoff is scoped to the proposal kind, the current tab and the relevant guest or account identity. It is not serialized into a URL, query string or browser storage. Normal client navigation can consume it. A hard refresh, opening the action in a new tab or losing the destination discards the unsaved handoff and shows a plain instruction to reopen the proposal from Connect your AI or the private inbox. An inbox receipt remains available there. A local JSON file must be reopened because previewing it created no stored copy.

The receiving page consumes the handoff once into component state. Existing account-change invalidation clears private content. Existing unsaved-draft protection continues to cover edits made after the receiving page opens.

## 8. Guest trip planner

The handoff opens the existing guest **Plan my trip** path in the same interface language, using a proposal-specific prefill rather than a question string. The planner is prefilled with the proposal title, one provisional day, ordered stop titles and each stop's private note. The imported summary and unverified references appear in a clearly labelled private proposal overview.

The trip remains unsaved while the owner reviews or edits it. Device save keeps its existing consent checkbox and explicit save control. Saving writes one device draft to the existing local trip store. It does not create an account trip, contact the backend, subscribe the person or change their consent for other features.

The saved device record gains bounded optional proposal metadata. It retains the proposal summary, a generic assistant-proposal origin and each stop's reference URL together with its reviewed Place identifier. It does not assert a delivery channel or assistant identity. The metadata is validated when a device draft is restored. Malformed or oversized metadata is discarded without discarding the supported trip fields. Reordering, moving or editing a stop carries its association and reference with that stop. Changing a title does not silently infer a new Place. The planner can remove or replace an existing association through the same public Places lookup.

The saved trip reopens through the existing saved-device-trips surface. Its title, notes, reviewed Places and exact guide matching behave like an ordinary manual guest trip. The interface identifies it as an imported assistant proposal so the traveller does not mistake the original suggestions or links for Kinnso-verified facts.

Existing account import remains a separate action. It copies the editable trip fields and private notes into the current account-trip shape. It continues to omit untrusted device-only provenance, reference URLs and Place identifiers because that import does not currently accept or verify them. The locally saved copy keeps those fields.

## 9. Place state on a saved trip

The planner's existing matching continues to read canonical Place identifiers from the saved trip. A stop that has no confirmed association contributes no Place identifier. An association that the owner removes stops contributing immediately. A reviewer cannot turn a proposal's free-text city into a destination match without a confirmed public Place.

The local record is untrusted input. Treating its Place identifiers as local planning hints does not grant access, change public data or bypass the existing server rules for an account shelf. Exact creator matching still passes through the existing public guide eligibility, withdrawal and current-version checks.

## 10. Private creator guide draft

### 10.1 Explicit creation

Guide creation is available only when the existing live session verification proves the signed-in owner is an active creator. The review still renders for a signed-in reader, but its create action uses the existing creator denial and session checks. A guest can preview a guide proposal without creating one.

The confirmed **Create private guide draft** action sends one bounded, idempotent creation request containing the normal private guide payload derived from the mapping in section 7.2, the original normalized proposal and the reviewer's Place choices. The server takes the owner from the verified session. It validates the same input bounds and creator eligibility as the current draft path.

The first explicit action creates the guide draft and its private import record in one atomic operation. It never updates an existing guide. A retry with the same request identity returns the same result if the first attempt succeeded. If an interrupted attempt cannot be confirmed, the review offers the existing safe retry behaviour without creating another guide. After success, the page reads the new draft back and opens its existing editor. A server failure leaves the review and choices intact in the current tab.

The new draft is private from the moment it exists. Opening the editor writes nothing further. Normal editing and autosave behaviour then apply to the confirmed private draft. Publication remains a separate existing action with its readiness checks, attestation and confirmation.

### 10.2 Private import record

A creator guide created from an agent proposal keeps a private import record alongside the guide. It is an audit of what was imported, separate from the guide's editable content and from Studio evidence.

The record contains the guide identity, its owner, a generic assistant-proposal origin, the server receipt time, a digest of the normalized proposal, the immutable normalized proposal as reviewed, and the confirmed association list with original stop positions and successful public display snapshots. It uses bounded values already accepted by the proposal parser and does not duplicate the editable guide payload or add participant information. It asserts no ingestion channel, receipt identity, connection identity or assistant identity. The inbox remains authoritative for verified delivery provenance while its own receipt exists.

Access is limited to the owning authenticated creator through the existing server boundary and to the internal operations needed for atomic creation. It has no public reader, public identifier, search index or public API projection. An inbox receipt and its connection remain governed by their existing consent, revocation and discard rules. The import record is independent so discarding the inbox receipt does not erase the creator's draft provenance.

The import record remains private for as long as the guide exists. Discarding a never-published draft or deleting the owning account removes it with that guide. Publication, unpublishing and withdrawal do not expose it.

The existing guide editor loads the record only for its owner and shows an optional **Imported proposal references** disclosure. It identifies the origin, shows the original summary and lists each original stop's unverified reference link and Place choice. This panel is reference material for the creator. It does not change descriptions, title, readiness, publication fields or attribution.

### 10.3 Sources and reuse rights

An assistant-supplied `sourceUrl` remains the public reference it claimed to use. The import record stores it so the creator can revisit and evaluate it. Journeys does not fetch its content, treat it as a quotation, accept it as proof of originality or infer a licence from its host or path.

The import record is not a Studio source document, a brief block, a verified source or a licence grant. It never satisfies source or rights requirements. The creator's normal publication attestation remains a separate statement that they reviewed the content and have permission to use everything included. Proposal notes and the original assistant text do not become creator-owned evidence because the creator opened or saved the draft.

The creator may rewrite, replace or remove proposal text through the ordinary editor before publication. Any attribution or source credit the public guide needs must be entered through the existing authoring fields and reviewed through the existing publication flow.

## 11. Storage, security and privacy

### 11.1 Guest path

Reviewing a trip and opening the prefill stay in memory. Only the planner's explicit device save writes IndexedDB. The saved copy stays in the existing device store and is readable to anyone using that browser, which is already explained before saving. Deleting a device draft removes its local proposal metadata with it.

The local proposal metadata is not a credential or permission. Restore validation ignores unsupported fields and preserves only the bounded, recognised metadata. No security decision reads assistant-provided text from the record.

### 11.2 Creator path

Creating a guide is the first creator-path write. It requires the same authenticated creator authority as the current editor and is idempotent. The private import record is stored in the existing internal schema through an additive, owner-scoped access function and an atomic draft-creation function. Database access is revoked from public and ordinary browser roles. Server-side reads derive the owner from the verified session.

No proposal content enters public guide snapshots, public availability checks, creator supply reads, Places, discovery counts, MCP search indexes or outbound provider requests. Public readers continue to use the existing guide tables and shapes without joining the import record.

### 11.3 Network and measurement

Viewing a proposal creates no provider or reference-page request. A reviewer-triggered Place search calls only the existing public Places read with the chosen query or exact candidate identity. It sends no proposal note, summary or source URL. The browser does not pre-search every stop in the background.

No analytics event is added for proposal review, Place selection, saving or opening a saved item. Existing aggregate crawler, agent-search and consented-referral counters do not change. Internal QA with synthetic proposals does not count as demand, a creator cohort or an enrolled traveller.

## 12. Compatibility and release boundary

The existing Connect your AI page remains the entry point in English and Hong Kong Chinese. This work adds no indexable public page and no new public API. It reuses the current proposal parser, inbox controls, Places read, guest trip planner, device store, exact guide matching, creator session check, guide draft authority and guide editor.

The guest path adds no server schema. The creator path needs one additive private database object set and rollback fixture for the import record and atomic creation. It must call or reuse the existing guide draft authority instead of reproducing its validation or bypassing the Studio write guard. It changes no public guide column or reader. The migration is prepared and tested only on a verified owned disposable target. It is not applied to a hosted database in this phase.

Production remains on hold. Voluntary signup stays disabled, the production traveller pilot stays closed, v2 tracking stays off, Kinnso.ai and Remix remain live, and the SEO migration stays on hold. Payments, paid scans and automatic publication remain off. Booking stays request-only.

## 13. Verification

Implementation must verify the complete human path rather than only the parser.

- A local JSON proposal and a delivered inbox proposal produce the same structured review for the same validated input. Order, duplicate names, Unicode text, each stop note, the summary and the last permitted reference URL survive unchanged.
- The review renders no flattened template text. Source links are labelled unverified, open safely and never cause a server fetch. Proposal content cannot create HTML, Markdown, script or extra links.
- Changing proposal input clears confirmation and prior Place choices. Duplicate stop names remain independently associated. Removing an association leaves the stop unchanged.
- Place search sends only an explicit selected query or identity. Only an active public candidate returned by the existing Places read can be linked. Unavailable searches never produce a linked identity. No search occurs merely because a proposal was opened.
- Continuing to the guest planner writes no URL parameter, history entry, cookie, web storage or IndexedDB record. A refresh before saving clears the unsaved handoff and explains how to reopen the proposal.
- The device planner preserves per-stop notes, source references and confirmed Place identifiers through edits, reordering, save, reload and reopening. Saving requires the existing device consent. Removing a Place changes exact matching. The saved device trip appears in the existing saved list and uses the existing matching rules.
- Existing account import still accepts the trip's supported fields without trusting or importing device-only provenance, reference URLs or Place identifiers. Malformed device metadata cannot make an invalid trip valid.
- A signed-out reader and a non-creator cannot create a guide draft. Session loss, account change or creator status loss prevents creation. An active creator's explicit action creates exactly one private draft and readback even when the response is retried.
- The creator editor reopens the draft with its ordered text and individual notes intact. The owner can read the private original proposal references. Public guide reads, public pages and anonymous API responses never contain the import record, original assistant snapshot, reference list or creator notes.
- The creator can add, move and edit days and stops normally. Missing proposal timings stay unset. Readiness, preview, attestation, publication, unpublishing and withdrawal remain separate from import and retain their current outcomes.
- A proposal reference URL is never treated as proof of rights or a verified Studio source. Import does not satisfy a publication source requirement or grant attribution. Creator publication still requires the existing explicit attestation and confirmation.
- The guest and creator paths have English and Hong Kong Chinese labels, preserve proposal text in its own language, work by keyboard on narrow screens and expose clear focus, status and error messages. Colour alone carries no meaning.
- The migration's rollback fixture proves owner isolation, active-creator enforcement, atomic creation, idempotent retry, no import record for ordinary saves, no public exposure and removal with a discarded draft or deleted owner. It runs on a verified disposable database and leaves no schema or row behind.
- Existing agent delivery validates and revokes keys exactly as before. Existing MCP and JSON catalogue output, skills read-only behaviour and discovery measurements are unchanged.
- The sitemap remains the exact approved 415-path membership. Robots, canonicals, hreflang, public structured data, account permissions, voluntary-signup state and all existing security boundaries are unchanged.

Connected browser and database evidence is required before a release decision. If the environment lacks a verified disposable target or browser, the limitation is recorded and database-backed release readiness remains unconfirmed. Automated fixtures prove engineering behaviour only.

## 14. Acceptance

- A traveller can import or receive a proposal, see each ordered stop and note as separate content, optionally link stops to active public Kinnso Places and continue to the guest planner without an account. Nothing is saved until the planner's explicit device-storage consent and save action.
- The saved device trip reopens with its title, individual notes, summary context, reference links and confirmed Place associations. Existing exact guide matching uses those associations under its current eligibility and withdrawal rules.
- A signed-in active creator can explicitly create one new private guide draft from the reviewed structure. Creation is atomic, retried safely and enforced by the server. Non-creators and invalid sessions cannot create one.
- The creator editor preserves the guide's ordered stops and individual descriptions. The owning creator can reopen a clearly separated private view of the original proposal and its reference URLs. The original import never appears in public guide data.
- Reviewed Place associations are human selections from the active public catalogue. They are optional, never inferred from text and never written by opening a proposal or searching.
- Agent-supplied reference URLs remain exact, unverified private references. They are never fetched for review, become original creator evidence, imply reuse permission or satisfy publication rules.
- The unchanged v1 protocol, inbox permissions, MCP transports, read-only discovery behaviour, search measurements, public routes and crawl boundary remain intact.
- All work remains local and reviewable. No production promotion, hosted migration, signup enablement, pilot activation, v2 tracking, payment, booking automation, paid scan, automatic publication or legacy-site change occurs.

## 15. Left to the builder

- Component boundaries and visual treatment inside the existing Connect your AI page, while keeping the current page structure, controls and accessibility conventions.
- The precise typed shape of the memory-only handoff and local guest metadata, including bounded restore validation and cleanup on navigation and identity changes.
- The additive internal record and owner-scoped function shapes, provided the draft and import are created atomically, ordinary writes remain unaffected and no public projection gains the data.
- Canonical digest input, bounded lookup batching and exact error wording consistent with the existing English and Hong Kong Chinese copy.
- Focused unit, API, migration and connected browser cases for the acceptance outcomes, plus preservation of existing inbox, device-trip, guide-editor and crawl-boundary suites.
