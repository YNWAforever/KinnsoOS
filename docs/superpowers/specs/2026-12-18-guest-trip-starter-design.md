# Guest trip starter design

**Status:** proposed for owner approval  
**Date:** 2026-12-18  
**Baseline:** published main `6d6eca9fd955cfc51ccf70a231a883524479518b`  
**Selected approach:** Approach 1, guest-first private trip planning

## 1. Intent

Let a traveller turn a reviewed Kinnso starter route into a personal itinerary without becoming a creator or signing in.

Today every public starter card leads to the creator guide editor. Personal AI agents in the unreleased Stage B branch also receive that creator handoff. A traveller who finds Nara, Kuala Lumpur, West Kowloon, Ueno or Siam therefore has no direct way to review the route, edit it and save it privately.

The existing Plan my trip flow can already build and save a manual device draft. This design adds a reviewed starter entry to that flow while keeping guide creation available for creators.

## 2. Goals

1. Add a guest-accessible Plan my trip action beside the existing creator action on every currently eligible starter card.
2. Show a reviewed, localized preview before any browser storage write.
3. Preserve reviewed attraction names, order, city and original article attribution.
4. Distinguish transport directions from reviewed attractions when a route title contains places that are not reviewed stops.
5. Let the traveller edit the preview and save only after explicit confirmation.
6. Reopen, edit and delete the saved copy through the existing device-draft tools.
7. Keep the existing creator guide action and all current public URLs working.

## 3. Non-goals

- No new public page, sitemap entry, robots rule, canonical or hreflang change.
- No new starter recipe, published guide, creator account or editorial identity.
- No account trip, automatic import, guide publication, booking action or payment.
- No MCP, catalogue, skill or hosted database change in this stage.
- No v2 event, new analytics event, raw itinerary content, prompt, search term or visitor identifier.
- No change to Kinnso.ai, Remix, signup, the closed pilot or SEO migration.
- No production promotion. Development stays on an isolated branch until separate review and release approval.

## 4. Approaches

### Approach 1: Reviewed preview into the existing device draft

The public card links to the existing localized Plan my trip screen with a bounded starter reference. The server validates the recipe and renders a preview. Confirmation creates one ordinary manual device draft containing only traveller-editable text. Existing storage, recovery, editing and deletion remain responsible for the saved copy.

This is the smallest path that gives guests a useful result and avoids a second itinerary format.

### Approach 2: Save a new starter-linked trip record

The saved record would retain starter key, attraction IDs, source version and route metadata. That would make later refresh and matching easier, but it requires a new persisted shape, migration of untrusted browser records and broader recovery rules before the first traveller can save anything.

### Approach 3: Require creator sign-in

The current guide handoff would remain the only action. This avoids new guest behavior but does not solve the approved traveller-planning need.

### Selection

Approach 1 is selected. Persist the traveller''s confirmed text, not a live binding to the starter. Re-review the source whenever the preview is opened or regenerated.

## 5. Traveller experience

Each eligible starter card shows two actions:

- Plan my trip, available to every visitor.
- Create a private guide, preserving the current creator sign-in and draft behavior.

Plan my trip opens the existing trip planner with `starter` and `lang`. For the Nara recipe, the first preview shows:

- Title: the reviewed route title.
- Day: one day labelled Day 1 in the recipe language.
- Reviewed stops: 興福寺, then 薬師寺, each linked to its active Place.
- Directions: the route title''s three station names shown separately as unverified directions, not as attractions or saved stops.
- Source: the original Kinnso article and Kinnso attribution.
- City and language: Nara and Japanese.
- Notice: opening the page saves nothing; the editor may be English or Hong Kong Chinese according to the existing account-language rule, while route text remains Japanese.

The preview starts with no date and the traveller''s current time zone. The traveller may edit the title, day title, stop names, order and note, add or remove stops, and choose a date. Confirmation is required before saving. After the existing read-back succeeds, the current device editor opens. Reload, edit and delete use the same controls already used for manual device drafts.

If validation fails, the planner explains that the route is unavailable and offers an empty manual plan. It does not display or save the stale route.

## 6. Validation and storage rules

- Resolve the starter through the existing starter inventory. Require the exact key, recipe locale, active archive edition, original canonical article, one shared city and every ordered stop active.
- Treat `lang` as the recipe locale. Reject a conflicting or unsupported combination.
- Build the preview on the server. The browser receives display text and public links, not a hidden draft ready for storage.
- Directions are derived only from names in the reviewed route title that do not exactly match a reviewed stop title. They are visible context only.
- The initial draft contains the route title, one day, and the reviewed stop titles in order. Directions never become stops implicitly.
- The saved record uses the existing manual device-draft shape and limits: title and day title up to 200 characters, 1-30 days, 1-20 stops per day, 200 total stops, stop names up to 200 characters and a note up to 4,000 characters.
- The first saved stop carries the source attribution and any personal note. The record does not gain a starter ID, Place ID list or guide authorship source.
- Opening, reloading or changing the source never writes. A withdrawn article, inactive Place, locale mismatch or unavailable inventory prevents a new preview and save.
- A copy already saved remains the traveller''s editable text. Later source withdrawal does not silently delete or rewrite it.

## 7. Boundaries left to implementation

- The exact localized labels, provided they preserve the two-action distinction and the no-save notice.
- The preview layout, provided directions and reviewed stops are visibly separate.
- Whether the existing planner component is prefilled or a small preview precedes it, provided confirmation and the current storage API remain unchanged.
- Test placement and fixtures, provided they use the existing disposable test boundaries.

## 8. Release gates

1. Owner approves this design after builder review.
2. Implementation is planned and reviewed separately on an isolated branch.
3. Tests cover all nine current recipes, Nara directions, stale-source refusal, confirmation, reload, edit, deletion and unchanged creator behavior.
4. The 415-path sitemap, robots, canonical, hreflang, signup-disabled, pilot-closed and v2-off checks remain unchanged.
5. Production promotion remains a separate decision after the discovery-wave gate. This design itself authorizes no merge or deployment.

## 9. Acceptance

- A guest can open any eligible recipe, inspect its reviewed stops and source, edit the itinerary and save nothing until confirmation.
- Nara saves 興福寺 and 薬師寺 when accepted unchanged. Its three stations remain directions unless the traveller explicitly adds them.
- A saved trip survives reload and can be edited or deleted without an account.
- Invalid or withdrawn sources produce no preview and no write.
- Existing guide links, manual planning, device recovery, booking request behavior and public indexing behavior remain unchanged.
