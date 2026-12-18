# Saved starter trip guide shelf design

**Status:** proposed for owner approval
**Date:** 2026-12-18
**Baseline:** local Stage C merge `a864bcf85` on `codex/stage-c-local-main-merge-20261218`
**Selected approach:** Option 1, connect a saved starter trip to the existing matching-guide shelf

## 1. Intent

After a guest saves a reviewed starter itinerary, show eligible published creator guides for that reviewed destination when the guest stays in the planner or reopens the device draft.

The shelf already exists for device and account trips with a destination context. A starter trip currently has no such context, so it cannot show matching guides. This change gives the saved starter copy its own guide-matching destination without changing its stops, credit, editing behavior or the existing v2 trip-intent flow.

## 2. Goals

1. Resolve the starter's reviewed city to an approved destination using the existing destination mapping.
2. Store that destination context only in the saved manual device draft.
3. Reuse the existing `TripIntentGuides` component and `/api/public-guides/matched` endpoint after save and on reopen.
4. Keep the context separate from `tripIntent` and keep all v2 measurement writers disabled for the starter path.
5. Leave preview-only browsing and unsaved editing without a shelf or guide lookup.
6. Leave missing mappings, unavailable matching and no published guides unable to block saving or editing a trip.

## 3. Non-goals

- No change to starter preview copy, ordered stops, directions, source credit, note behavior or save limits.
- No new public page, sitemap entry, robots rule, canonical or hreflang change.
- No new API route, database table, migration, MCP or catalogue change.
- No v2 event, journey-flow write, raw content, search term, visitor identifier or other new analytics.
- No new matching algorithm or shelf design; reuse the existing eligible-guide reader.
- No change to account trip import, account trip matching or account tracking.
- No booking form addition, payment, paid scan, creator publication or automatic action.
- No change to voluntary signup, the closed traveller pilot, Kinnso.ai, Remix or SEO migration.
- No production configuration change or deployment.

## 4. Current state

- `readStarterTrip` validates the starter and builds its localized preview. Its stops share one validated city QID.
- `/api/starter-trip` confirms only `starter`, `lang` and the source digest, then currently returns only `{ok: true}`.
- `reviewStarterTripSave` builds an ordinary manual device draft. It does not set `tripIntent` or `destinationId`.
- `GuestTrip` has optional `destinationId` and `tripIntent` fields for the existing trip-intent flow. `tripIntent` participates in v2 measurement and account import.
- `GuestPlanner` already renders `TripIntentGuides` when the existing matching flag and destination fields are present. That component needs a destination UUID and a city QID for a device trip.
- `/api/public-guides/matched` already checks its access mode and validates or re-resolves the city-to-destination mapping before reading published guides. It returns denied when the trip-intent mode is closed.

## 5. Approaches considered

### Approach 1: Separate device-only guide context

Add an optional device-only `guideContext` to a manual `GuestTrip`. On starter confirmation, the server resolves the reviewed city QID through the existing approved destination mapping and returns the optional context. The saved draft keeps the context locally. The existing device shelf renders from it, with measurement explicitly disabled.

The saved itinerary remains an ordinary manual draft. The v2 `tripIntent` field stays absent.

### Approach 2: Reuse `tripIntent` and `destinationId`

This would need fewer new field names, but `tripIntent` is an input to v2 and account-import behavior. `TripDraftHandoff` already calls `recordDeviceTripSaved` for a saved copy with `tripIntent`, and `TripIntentGuides` records shelf activity when measurement is enabled. Reusing that field would risk turning on tracking for a feature that must stay off and would make account import treat a guest matching hint as a consented planning flow.

### Approach 3: Look up guides by the displayed city name

The existing public device endpoint is keyed by a validated city QID and destination UUID. A free-text city label is ambiguous across languages and could match unrelated guides. No new text search is needed for this step.

### Selection

Approach 1 is selected. It is explicit about the difference between a local matching hint and a measured trip-intent flow.

## 6. Data flow

1. A guest completes the existing starter preview and confirms the device save.
2. The browser sends the existing review request: only `starter`, `lang` and `digest`.
3. `POST /api/starter-trip` rechecks the source and digest as it does today. After a successful recheck, it derives the validated city QID from the resolved starter, not from display text or the browser.
4. The server attempts the existing city-to-destination lookup. A mapped city produces `guideContext: {cityId, destinationId}`. No mapping or an unavailable lookup produces no context; it does not fail the save.
5. The successful response carries `guideContext` when available. The browser validates its shape, then includes it on the new manual `GuestTrip` alongside the existing title, days, stops, notes, timezone and date.
6. Immediately after the existing storage write and read-back, the saved-device view renders the existing `TripIntentGuides` component in device mode with the saved trip ID, city QID and destination UUID.
7. On a later visit, reopening that device draft restores the same context and shows the same shelf.
8. The component calls the existing `/api/public-guides/matched` endpoint. Existing access mode, mapping checks, guide eligibility and empty/partial/unavailable handling decide what the traveller sees.

## 7. Stored context and compatibility

- Add one optional `guideContext` object to `GuestTrip`, accepted only for manual device drafts. It contains only `cityId` and `destinationId`.
- Validate `cityId` with the existing public city-QID format and `destinationId` as a UUID, stored in canonical lowercase. Reject unknown members. A malformed optional context is ignored when restoring a draft; it does not discard the readable itinerary.
- Keep `tripIntent` absent and do not populate top-level `destinationId` for starter trips. Existing manual trip-intent drafts continue using their current fields and behavior.
- Existing device drafts without context remain valid. Non-manual guide copies do not accept a guide context.
- Editing metadata, adding or moving days and stops, and ordinary save snapshots preserve the context through their existing copy/spread behavior. Tests must pin that behavior.
- This context belongs to the saved starter copy after confirmation. Later starter withdrawal, edits to stop names or subsequent guide publication do not rewrite the saved draft or its destination context.
- Account import (`previewLocalImport` and its server payload) does not copy `guideContext`. Account matching and account tracking remain outside this change.

## 8. Interface behavior

- `GuestPlanner` renders the existing device shelf only when the existing matching flag is on and a saved draft has a valid guide context. No shelf or guide fetch occurs during the unsaved starter preview.
- Immediately after confirmation succeeds, the saved-device view shows the shelf above the existing device editor controls. Reopening the copy through the existing device-draft restore flow shows it in the same place.
- The shelf keeps its existing localized heading, up-to-three published guide links, creator attribution, original Guide link behavior and empty/partial/unavailable messages. It adds no booking, editing or publish control.
- For a starter-derived context, measurement is explicitly off: no `recordDeviceTripSaved`, `recordShelf`, `recordMatchedGuideOpened` fragment or other v2 writer runs for this path, even if the app-level journey flag is enabled. Existing non-starter device and account trip-intent flows keep their current measurement setting.
- If no context was stored, or the existing matching flag is off, the shelf is omitted. If the context is present but the existing access mode or mapping refuses the lookup, the existing component hides or reports the existing result; it never exposes guides through a new path.

## 9. Safeguards and failure behavior

- Destination mapping failure never blocks starter preview, confirmation or editing. The save continues without a shelf.
- The guide shelf never writes to the trip, does not alter save read-back and does not gate the existing save button.
- The browser never supplies its own city or destination to the confirmation write. The context comes from the server's fresh recheck and is only a local matching hint; the guide endpoint rechecks the mapping and access mode for every shelf request.
- Production stays governed by the existing trip-guide matching flag and traveller trip-intent access mode. While that mode is closed, a request to the public matching endpoint remains denied and no shelf is shown. No environment value, flag, database function or access policy is changed by this design.
- All existing holds remain: production promotion on hold, PR #152 unmerged and draft, voluntary signup disabled, production pilot closed, v2 tracking off, Kinnso.ai and Remix live, SEO migration on hold, booking request-only, payments/paid scans/automatic publishing off.

## 10. Acceptance and verification

- A confirmed starter with a mapped city stores a manual draft with `guideContext` and without `tripIntent` or top-level `destinationId`.
- After save and after reopening, the device shelf requests the existing matched-guides endpoint with the stored city QID and destination UUID. It renders eligible guide links and the existing empty message when there are none.
- An unmapped city or unavailable mapping still saves the trip without a shelf. Invalid or tampered stored context is dropped without losing the readable trip.
- The unsaved preview performs no shelf lookup. A closed access mode or missing context shows no guide cards.
- Device-draft editing, restore, save read-back and existing `tripIntent` behavior pass focused regression tests. Starter-path tests prove no v2 journey-flow writers or tracking fragments run; existing trip-intent tests keep their expected behavior.
- Browser verification uses only local or approved disposable fixtures. It covers confirm, save, shelf render, guide link, reload/reopen, empty shelf and closed/denied hidden shelf in both planner languages.
- Sitemap membership (415 existing paths), robots, canonical and hreflang output remain unchanged. No production change is included in implementation.

## 11. Release gates

1. Owner approves this design after builder review.
2. Implementation is planned, built and reviewed on a separate isolated branch without merging or deploying.
3. Green focused and connected checks prove the above behavior on disposable data.
4. Hosted release and any matching-mode decision remain separate. This design does not open guest guide matching while the traveller pilot is closed.
