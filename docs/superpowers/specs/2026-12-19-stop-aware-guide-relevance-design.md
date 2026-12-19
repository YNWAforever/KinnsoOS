# Stop-aware guide relevance and creator coverage

Approved direction on December 19, 2026 after selecting Option 1. Design base `9e3343881` on the merged traveller-first branch. This document is the design only. Implementation waits for approval of this document.

## Purpose

The traveller loop now reaches a private saved trip and a matching-guide shelf. The shelf still chooses guides by destination or normalized city name. That can show a guide for another neighbourhood or hide the fact that no relevant guide exists.

The connected journey work recorded this limitation directly. Nara, West Kowloon and Kuala Lumpur had no topic-specific published guide, while a Hong Kong city result could cover a different neighbourhood from the saved stops. The creator Studio already asks for reviewed Places on guide stops and can open a reviewed starter route, but it gives no feedback about which reviewed starter stops a draft actually covers.

This phase makes the guide shelf explain what overlaps the traveller's saved stops. It also gives the current creator draft a private coverage view against the reviewed starter routes. Exact Place identity is the relevance signal. City or destination matches remain available as an explicitly labelled fallback.

## Goals

- Match eligible published guides to a saved trip using exact reviewed Place identities from the trip's stops and the guide's current published stops.
- Put guides with more saved-Place overlap first and explain the fit in plain language.
- Keep destination or city guides as a visibly separate fallback when the saved trip has no exact overlap yet.
- Show the creator which reviewed starter stops the current private draft covers, updating from local edits without sending draft content anywhere.
- Preserve existing matching access modes, privacy, eligibility, withdrawal, creator-status, locale, booking-date and recovery rules.
- Keep older or manual trips without Place identities usable through the existing destination or city fallback.

## Non-goals

- No semantic similarity, free-text title matching, inferred neighbourhood, popularity ranking, sponsored placement or paid ordering.
- No new public page, sitemap entry, robots rule, canonical, hreflang, structured-data claim or SEO migration.
- No automatic guide creation, auto-filled guide content, automatic publication, placeholder creator or guaranteed guide supply.
- No use of private drafts, notes, dates, titles or account identity as a public matching input.
- No new traveller or creator tracking event. The v2 journey flow stays off.
- No change to signup, the closed production traveller pilot, booking scope, payments, paid scans, scheduled-job ownership or the legacy sites.
- No production promotion or hosted database update. Development stays on an isolated branch behind the existing controls.

## Constraints and safeguards

- Matching remains unavailable unless the existing matching flag is on and the existing traveller trip-intent access mode permits the request. A closed mode still refuses the request. A missing or unapproved city-to-destination mapping still produces no shelf.
- The traveller's account trip is read through its existing owner-bound snapshot. In public mode, the device-trip endpoint receives only bounded public matching inputs from the local draft and never receives the trip title, notes, dates, owner or account identity. In pilot mode, same-origin session credentials and the actor header authenticate and authorize access and are not used as matching inputs. No trip title, notes, dates or owner trip binding enters the body.
- A guide is eligible only when its existing public visibility checks pass, including current published version, creator status and public profile, non-demo status, source visibility, locale eligibility and withdrawal checks.
- Exact overlap uses the current visible published version. Editing a draft does not change its match result before publication. Withdrawing or replacing a version immediately changes which Place identities the guide covers.
- The shelf stays absent until the trip has an existing valid destination or city context. Stop identities add precision inside the existing eligible context. They do not create a new way around a closed mapping or access mode.
- Creator coverage is private authoring feedback. It never appears on a public guide, never changes matching order and never blocks saving or publication.
- Public starter coverage uses the same validated inventory as the existing Studio shelf. Unavailable inventory removes the coverage view. No partial or guessed starter route is shown.
- The existing 415-path sitemap, robots allowlist, canonical and hreflang rules remain unchanged.

## Approaches

Three ways to improve relevance were considered.

1. **Exact Place overlap with a derived published-version lookup and explicit destination fallback.** Match only reviewed Place identities from the current visible published guide version, order exact overlaps first, and fill remaining shelf space with city or destination cards that are labelled as broader matches. Add a private Studio coverage view from the same reviewed starter Places. This is predictable, testable and independent of paid or popularity signals.
2. **Re-rank the existing candidate cards inside the browser or application after fetching them.** The current reader already loads a bounded candidate set. Reading every candidate's full guide would be possible without a database read change, but it adds many server-to-backend calls for one shelf request and can miss an older exact guide outside the recent candidate window. It also adds ranking work after visibility checks without improving the underlying query.
3. **Use titles, summaries or model similarity to infer relevance.** This can surface a plausible guide for a different place, varies with wording and model state, and cannot be audited as cleanly. Creator promotions or popularity would add another problem: relevance would depend on attention rather than actual stop coverage.

The first approach is selected. It uses the reviewed identifiers already carried by trips and guide stops and keeps every visible claim about fit tied to data the traveller can inspect.

## Design

### 1. Preserve reviewed stop identities in saved trips

Account trips already store an optional `placeId` on each stop. Published guide stops already carry an optional `placeId` and the public guide reader returns it.

Reviewed starter previews currently send only stop titles and links to the planner. The saved device copy keeps stop text, time and notes, with no Place identity. This design adds the validated reviewed `placeId` to the starter preview and to a saved device stop as an optional local field.

- `StarterTripPreview.stops` keeps its title and public link and adds the reviewed Place UUID for the same ordered stop.
- `GuestTrip` stops may carry an optional `placeId`. Existing records without it stay valid. Restoring a device draft keeps a valid UUID and ignores an invalid value without discarding the copy.
- The starter-trip save request keeps its existing three-field review envelope. The reviewed preview's Place IDs are matching hints derived from the validated server preview. They do not grant access or authority, and the matching reader validates their shape before use.
- A starter's reviewed stop identity follows an unchanged stop when the traveller reorders lines. A new or renamed line starts without an inferred identity. After saving, a stop is a structured record: renaming its title keeps its Place identity, and replacing it requires removing that stop and adding another. This mirrors ordinary trip editing and avoids guessing that different text means the same place.
- Account trip import continues to use its existing untrusted-device boundary. Local device Place IDs are not promoted into account-owned Place links through import. An imported copy without server-owned stop identities uses the destination fallback. Account trips that already have saved stop Place IDs use them normally.

### 2. Exact guide matching

The public guide side needs a read-only view of the current published guide's stop Place IDs. A derived SQL read function can return the Place UUIDs from the latest current, readable, non-withdrawn guide version for the same guide row used by existing recommendation filtering. It is computed from the version content rather than copied into a mutable column. A draft revision or a tombstoned version therefore cannot leave stale match identities behind.

The match read keeps its existing eligibility query and access checks. When reviewed trip stop IDs are present, it also finds public guides whose current published version has at least one stop with an equal `placeId`. Existing creator and guide visibility rules run before any card is returned. Exact matching uses array intersection over distinct valid UUIDs. Once the trip has passed the existing access and context checks, an exact guide needs only reviewed Place overlap. Its own destination or city label does not also need to equal the trip context, so a multi-city guide that covers a saved Place remains eligible. Destination or city equality decides the fallback cards.

Exact candidates are ranked before applying the bound. The read model orders eligible exact guides by distinct matched saved-Place count, then existing publication recency and stable guide ID, and returns the bounded top results to the application. The exact read also returns the version number of the latest-version row that supplied the overlap. Before a ranked exact card is returned, the application revalidates it against the anonymous public guide read: the guide must still be an itinerary whose version equals the ranked version and whose stops still contain every matched Place ID. A version mismatch, a missing or non-itinerary public shape, or a containment failure rejects that candidate as malformed, so a newly published version cannot preserve an older ranking. The existing recent-candidate window applies only when looking for destination fallback cards.

The shelf returns cards in two kinds.

- **Saved-place match.** The guide shares one or more reviewed Place identities with the confirmed saved trip. A card carries the matched Place UUIDs so the interface can count overlap against that copy. The count uses distinct non-null Place IDs from the saved trip. If a trip visits the same Place twice, that Place counts once, and a text-only stop without a reviewed Place is not counted as a known Place. The card states the fit, for example `Covers 2 of your 3 saved places` or `Covers your saved place`.
- **Destination fallback.** The guide matches by the existing destination UUID or normalized city label but has no saved-Place overlap. It is labelled as a destination guide and asks the traveller to check its stops. This label appears even when no saved Place IDs exist.

Exact cards sort by distinct matched saved-Place count, then the existing publication recency and stable guide ID order. Fallback cards follow and keep their existing order. Up to three cards fill the shelf as today. When both kinds appear, the interface separates them with an explicit heading for the other destination guides. Fallback cards never appear above an exact match and do not show a saved-place count.

If the saved trip has no usable Place IDs, matching behaves as it does today and returns only clearly labelled destination fallback cards. If the trip has Place IDs and no published guide shares one, the same labelled destination fallback is used. A guide with no reviewed stop Place IDs, such as a summary guide or a guide authored without Places, remains eligible only as a fallback.

Fallback honesty covers inconsistent metadata as well as empty overlap. A response that explicitly claims a saved-place match is accepted only when every returned matched Place ID belongs to the confirmed saved-Place set used for that response. Explicit exact metadata with zero local overlap or with any unmatched ID is rejected and omitted rather than relabelled as a destination guide. If any candidate is rejected, the shelf reports `partial` with retry available; if no valid candidates survive, it reports `partial` or `unavailable` and never shows a destination fallback label for rejected exact metadata. Genuine `destination` metadata with no matched IDs remains fallback, and the intentionally supported legacy response missing `match` metadata stays compatible as destination fallback.

### 3. Where the saved stops come from

The account shelf already has a server-owned trip snapshot. Its endpoint reads the saved stops' non-null Place IDs on the server and passes them to the matching read. No Place IDs need to enter that endpoint's request URL.

The public device shelf has no server trip. Its request may carry a bounded list of the confirmed saved copy's reviewed stop Place IDs alongside the existing destination and city context. Only valid public UUIDs are sent. The request excludes the trip ID, title, dates, notes, route text and any account link. The response is a read-only guide shelf.

The server derives the traveller trip-intent matching mode (`closed`, `pilot` or `public`) from the existing environment configuration and carries it through the account-shell context to the device shelf. That server-derived mode selects the device transport. An explicit `public` device GET or POST omits browser credentials (`credentials: 'omit'`) and omits the actor header even if a browser session supplies an actor for other UI purposes. An explicit `pilot` device request keeps same-origin session credentials and the existing actor header, because the authoritative membership check and stale-actor rejection depend on them. Account shelves keep their existing owner-bound same-origin and actor transport. Closed modes remain denied by the server gates. The UI mode is not an authorization boundary, and no client-chosen query parameter or header can enable pilot access. Isolated legacy fixtures without shell context or an explicit mode remain compatible, while production rendering always supplies the server-derived value.

The device shelf uses the last confirmed saved copy. Unsaved title, note or schedule edits do not change the matching request. A confirmed save updates the saved Place IDs and refreshes the shelf. Restoring a different saved copy or deleting it replaces or clears those IDs. The existing date-hint getter continues to use only confirmed dates at navigation time.

### 4. Creator coverage in Studio

The authenticated Studio guide editor adds a private `Reviewed starter coverage` panel. It compares the current draft's selected stop Place IDs with the reviewed starter routes already used by the Studio starter shelf.

The server passes a bounded projection of the already validated starter inventory into the editor. Each route carries its reviewed identity, route title, city and ordered stop Place IDs and titles. The creator's draft payload remains client-side for this calculation.

- A route with overlap shows how many of its reviewed stops the draft currently covers. Coverage uses distinct reviewed Place IDs, so two draft stops that select the same Place cover that route stop once.
- A draft with selected Places that match no reviewed starter route says that none of its Places match yet and points the creator to the Places library.
- A draft with no selected Places says that adding Places will show coverage.
- Reviewed starter routes appear in the existing shelf order, independent of draft edits.

Adding, removing, reordering or changing a stop through the existing editor and Place picker updates coverage locally. Moving a stop between days does not change which Places it covers. Coverage never inserts stops, fills descriptions, changes validation, edits the draft or toggles publication readiness.

The panel is visible only inside the authenticated, ready creator editor when the validated starter inventory is available. If the inventory is unavailable, the panel is omitted. It is absent from public guide pages and from another creator's draft. It uses no demand estimate, traffic history, save count or match-order data.

### 5. Shared shelf and interface behaviour

The existing `TripIntentGuides` shelf keeps its loading, empty, partial, unavailable, retry, access-denial and closed-mode states. It adds localized fit text for exact and fallback cards. English, Hong Kong Chinese and the Japanese device shelf use the same underlying match kinds. No private trip text is used in server-rendered labels.

The bookshelf remains advisory. Opening a matched guide from an exact or fallback card uses the same guarded navigation and optional confirmed-date handoff. A guide opened from an exact card still marks its source normally. Existing creator withdrawal, matching visibility and source-link behavior apply to both match kinds.

The guide catalogue, agent search and public guide pages keep their current data and ordering. Stop match metadata belongs only to the authenticated or local shelf response and is not added to public agent results.

## Data, privacy and measurement

- The database change is limited to a read-only derived guide-stop identity lookup on the current visible published version. No personal trip data is stored in a guide match table.
- The public device request contains only bounded public Place UUIDs plus the existing destination and city inputs. A public device request omits cookies and the actor header; a pilot device request retains same-origin session credentials and the actor header for the authoritative membership check and stale-actor rejection. The public endpoint never stores those inputs as journey or discovery measurements.
- The account endpoint derives stop IDs from its owner-bound snapshot. It does not accept them from the caller.
- Creator coverage is computed in the browser from a server-prepared public starter projection and the current draft. No draft text or Place selection is sent for coverage.
- No new analytics event, counter, prompt, search term, saved-Place ranking log or v2 flow is introduced. Existing shelf observation and guide actions stay behind their current gates.

## Acceptance

- Saved reviewed starter device copies retain reviewed Place IDs for unchanged stops and reordered lines. Renamed or newly added starter lines receive no guessed ID. Existing device copies without IDs still open and restore.
- A confirmed device save updates the matching input. Unsaved stop edits do not change it. Restoring another copy or deleting the active copy replaces or clears it.
- An owner-bound account trip sends its saved stop Place IDs from the server snapshot. A caller cannot supply a different trip's IDs through that endpoint.
- Eligible published guides with overlapping reviewed stops appear before destination fallbacks and carry accurate overlap counts. A guide with more overlapping stops sorts first. Ties retain current recency and stable-ID ordering.
- Draft edits to a published guide do not change its match result until a new visible version is published. Withdrawal, unpublishing, creator unavailability, source withdrawal and malformed guide content remove or fall back through the existing eligibility rules.
- Exact matching records the ranked current version and anonymous revalidation rejects a guide whose current itinerary version changes, is missing or non-itinerary, or no longer contains every matched Place ID. A rejected exact candidate is reported as partial or unavailable and cannot return as destination fallback.
- Explicit `saved_places` metadata is accepted only when every matched ID belongs to the supplied confirmed saved set; inconsistent exact metadata is rejected with partial or unavailable behavior and never displayed as a destination fallback. Legacy missing metadata and genuine destination fallback cards keep their existing behaviour.
- Public device GET and POST requests omit browser credentials and the actor header, while pilot device requests retain same-origin session credentials and the actor header. Account shelves keep their same-origin actor-bound transport, and closed modes remain server-denied.
- With no saved Place IDs, an empty exact overlap, a matching flag off, a closed access mode, a missing mapping or a city-only trip, the shelf returns the existing allowed destination fallback or its current unavailable or denied state. It never presents fallback as exact overlap.
- The shelf labels exact and destination cards accurately in English, Hong Kong Chinese and Japanese. Existing retry, partial, unavailable, empty and denied behavior remains intact.
- The Studio editor shows the current draft's reviewed starter coverage, updates as Places or stops change, preserves the reviewed route order, and shows the two empty states. Removing availability of the starter inventory removes the panel. Coverage does not alter the draft, validation or publication controls.
- No draft text, notes, titles or account identity enters a public matching request. No public guide, agent catalogue item or search result contains private match metadata.
- The exact 415-path sitemap, robots, canonical, hreflang and structured-data rules remain unchanged. No production flag, hosted migration, feature activation, payment, booking, paid scan or automatic publication is included.

## Left to the builder

The builder may choose the exact read-only database helper or equivalent bounded query shape, request parameter name for the device Place IDs, result-card field names, component split, copy tone and spacing. Preserve the existing gates, card eligibility, privacy limits, deterministic order, fallback honesty, device compatibility and creator-only coverage behaviour above.
