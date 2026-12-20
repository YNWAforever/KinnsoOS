# Trip Booking Date Handoff Design

**Status:** proposed for owner approval
**Date:** 2026-12-18
**Baseline:** local traveller and agent integration `bd1be3784`
**Selected approach:** Option 1, carry a saved device trip's dates into the existing request-only booking form through an optional local hint

## 1. Intent

A traveller can already save a private starter trip, open a matching published guide, and see the existing request-only booking form. The form starts with the same generic date and has no knowledge of the saved itinerary. This design lets the traveller choose to reuse the saved trip's dates when they open a matched guide from that trip.

The handoff is optional, local and explicit. It carries only calendar dates. It never transfers the trip title, stops, notes, device identity or any account link, and it never submits a booking.

## 2. Goals

1. When a traveller follows a matched guide from a saved device trip, make only that trip's date range available to the booking form in the same browser tab for a short time.
2. Derive the range from the last confirmed device-trip save, never from unsaved form fields.
3. Offer an explicit **Use dates from my saved trip** action inside the authenticated booking form. Do not overwrite the form automatically.
4. When chosen, fill only the start and end dates. Preserve the traveller's party size and message.
5. Keep the existing request-only booking, availability, duplicate protection, retry recovery and withdrawal behavior.
6. Add no server field, cookie, URL parameter, analytics event or scheduling signal.

## 3. Non-goals

- No transfer for account trips opened from `TripWorkspace`; this phase covers saved device trips only.
- No sharing of trip title, city, stops, directions, notes, time zone, party size or device owner identity.
- No automatic form fill, automatic submission, reservation, payment, creator contact or booking confirmation.
- No availability check or reservation when the hint is created or applied.
- No new booking widget or moving the booking form from the guide page into the planner.
- No use of journey-flow storage keys, tracking fragments or v2 writers for the date hint.
- No change to booking API fields, database functions, emails, notifications, creator workflows, guide matching, sitemap, robots, canonical or hreflang behavior.
- No production promotion or activation of signup, the traveller pilot, payments or paid scans.

## 4. Current behavior

- `GuestPlanner` holds the saved device trip in `draft`. Manual trips can have `startDate` and one to thirty day entries. Changes remain unsaved until the existing Save action confirms storage and read-back.
- The device planner renders the newer `guideContext` shelf and the older `tripIntent` shelf through `TripIntentGuides`. Starter-derived shelf activity uses measurement disabled. Existing legacy trip-intent behavior stays as it is.
- A normal same-tab click on a matched guide calls `requestNavigation(href, prepareDestination)` from `UnsavedDraftGuard`. The component checks whether edits are unsaved. When leaving is allowed, including after Save and leave, the router calls `prepareDestination` to obtain the final destination and pushes it. The callback does not run when navigation is cancelled.
- Guide pages render `BookingRequestPanel` through the signed-in guide workspace and the public guide page. After authentication, its `BookingForm` starts with a generic future date, an empty optional end date, party size two and an empty message.
- `BookingForm` already saves edited drafts and pending commands per account and guide. It reuses the same request ID on retry and keeps the user's edited fields after a failed or unclear result.
- The booking labels already cover all seven public languages.
- No trip dates currently cross from the planner to the guide page.

## 5. Approaches considered

### Approach 1: One-time tab-scoped date hint with explicit apply action

On the shelf link's committed navigation path, compute an optional date range from the last confirmed saved device trip and write a small record to the current tab's `sessionStorage`. The booking form reads it only for that exact guide, offers an explicit action after sign-in and recovery readiness, and clears it when applied or when a request succeeds.

The hint contains dates only, lives for at most thirty minutes, and is naturally removed when the tab closes. A direct visit, different guide, new tab or expired record shows the unchanged form.

### Approach 2: Put dates in the guide URL

Query or fragment values would survive sign-in redirects easily, but they enter browser history and may reach server logs or copied links. They are harder to expire and make a private trip range part of a shareable address. Rejected.

### Approach 3: Reuse journey-flow storage or automatically prefill

The existing journey-flow fragments and local records are for measured, consented trip-intent flows. Reusing them would mix a booking convenience with v2 tracking, and starter shelf activity already disables measurement. Filling fields automatically would also risk replacing dates a traveller had already typed or recovered. Rejected.

### Approach 4: Fetch an account trip on the server

This would not help a device-only trip, which has no account record, and would require a new association between an account trip and the guide. It adds authorization and retention work without serving the selected guest flow. Rejected for this phase.

### Selection

Approach 1 is selected. The range is a short-lived local suggestion, and only the traveller's explicit action puts it into the existing request form.

## 6. Traveller experience

1. The traveller saves a manual device trip with an optional start date and one or more days. A trip with no start date creates no date hint.
2. From the matching guide shelf, the traveller opens a guide in the same tab. If the planner has unsaved edits, the existing guard runs first. The date hint is written only when leaving actually proceeds. After **Save and leave**, it uses the newly confirmed saved copy. After **Discard unsaved edits**, it uses the previous confirmed saved copy. Continuing to edit writes no hint.
3. On the guide page, the traveller signs in if required. The hint remains in the same tab across the sign-in redirect and remains valid until its short expiry. Signing in does not apply it.
4. Once authentication and existing local recovery are ready, `BookingForm` shows the localized action **Use dates from my saved trip** when a valid hint exists for this guide. A short note says only saved trip dates are suggested and nothing is sent until the traveller chooses the existing **Send request** action.
5. If the traveller selects the action, the form fills the preferred start date and, for a multi-day trip, the inclusive end date. Party size and any message are preserved. A one-day trip leaves the optional end date empty. The action reports that dates were added, is consumed, and disappears.
6. The traveller may edit or clear the dates and other fields before explicitly sending. The existing availability error, request recovery, duplicate protection and withdrawal rules apply unchanged.
7. If the traveller sends a request without using the hint, a successful request clears the hint. Until an action is taken, the hint expires after thirty minutes or when the tab closes.

The action is not shown before authentication, while recovery is not ready, while a pending request command exists, or while a request is busy. If a recovered draft already exists, it is left untouched until the traveller explicitly chooses the action. Choosing it then changes only the two date fields and keeps the recovered party size and message.

An ordinary new-tab, middle-click or keyboard-modifier open, a direct guide URL in a tab with no stored hint, and a link from another page write no hint. These paths remain normal guide visits.

Once a hint has been written for a guide, it belongs to that guide and browser tab for its short lifetime rather than to one page view. Reloading the guide or returning to that same guide in the same tab before it is consumed, cleared or expired can offer the action again. This keeps the suggestion available if the traveller refreshes or goes through sign-in. Browsers may clone `sessionStorage` for their own Duplicate Tab command. A cloned hint is accepted for its remaining lifetime because it contains only the same local date suggestion; ordinary new-tab opens through the guide link still write no hint.

## 7. Local hint contract

The browser-only helper owns a single `sessionStorage` record under a versioned key. It stores:

```ts
type BookingDateHint = {
  version: 1;
  guideId: string;       // UUID of the specific matched guide
  startsOn: string;      // YYYY-MM-DD
  endsOn: string | null; // inclusive YYYY-MM-DD for a multi-day trip, null for one day
  expiresAt: number;     // epoch milliseconds, thirty minutes after creation
};
```

- `guideId` must be a UUID. `startsOn` and `endsOn`, when present, must be real calendar dates in canonical ISO form and within the existing booking form's allowable meaning. `endsOn` must be on or after `startsOn` and no more than 29 days after it because a device trip has at most thirty days.
- The range is derived only from a manual saved copy whose `startDate` is a real calendar date on or after the booking form's earliest allowed date. Its length is the saved copy's `days.length`. The inclusive end is the start plus `days.length - 1` calendar days in UTC. With one day, `endsOn` is null.
- A missing, invalid or past start date, a non-manual guide copy, or a trip outside the existing limits produces no hint. The date hint never uses time zone to shift the calendar day.
- Only one record is kept per tab. A newer committed shelf click replaces or clears it. Reading requires the exact `guideId`, a start date on or after UTC today and a live expiry no more than thirty minutes away. Reloading or returning to the original guide can offer it again until it is applied, a request for that guide succeeds or it expires. A valid record for a different guide is ignored and preserved. Invalid JSON, wrong versions, unknown members, invalid or past dates and invalid, expired or overlong expiry are ignored and removed where safe.
- The limit is the earlier of tab close and thirty minutes after the shelf click. Time comparison uses the browser clock for this convenience only. Server booking validation remains authoritative.
- `sessionStorage` access is guarded. Unavailable or throwing storage silently disables the hint and never blocks navigation or booking.
- The record contains no trip ID, title, city, destination, stop, note, time zone, owner ID or account ID. It is not placed in URL parameters, fragments, IndexedDB, localStorage or the booking request payload.

## 8. Component responsibilities

### Saved-trip source and shelf link

- `GuestPlanner` keeps a reference to the last confirmed saved manual copy. It initializes that reference from the restored or newly saved device draft and updates it only after a save read-back succeeds or an existing copy is resumed. Failed saves leave it unchanged.
- `GuestPlanner` supplies a small getter to `TripIntentGuides` that derives the date hint from that last confirmed copy. A non-manual trip or a copy without a usable start date returns no hint.
- `TripIntentGuides` accepts the optional getter for device shelves. Inside its existing same-tab link navigation callback, only when `deviceOnly` is true and only after the unsaved-draft guard has allowed navigation, it reads the last confirmed date range and writes the hint for that clicked `guide.id`. It catches storage failures and always navigates. Account trips pass no getter.
- The hint write has no dependence on `measurementEnabled`, the journey-flow client or the selected guide anchor's tracking fragment. Existing starter measurement remains false and existing non-starter behavior is unchanged.

### Booking form

- `BookingForm` gains optional detection of a valid hint for its own `guideId`. Reading occurs only in the authenticated form after the existing recovery hook is ready, inside a browser-only effect. Anonymous visitors see the existing sign-in prompt only.
- The localized action and note are rendered inside the component that owns the draft fields, near the booking form. The English labels are `Use dates from my saved trip` and `These dates came only from your saved device trip in this tab. Nothing is sent until you choose Send request.` Equivalent labels are added to `bookingLabels` for `en`, `zh-HK`, `zh-tw`, `zh-cn`, `ja`, `ko` and `th`.
- The existing shelf-click interception is active only for `en` and `zh-HK` planner locations. The hint write uses that guarded path and does not expand shelf navigation to other locales. The booking form can already appear on guides in all seven public languages, so its action and note are localized for all seven. A guide page in another language can display an existing or cloned same-tab hint only after the form's normal authentication and recovery checks pass.
- The action is available when a valid hint exists, recovery is ready, no pending command exists and the form is not busy. Before applying, it reads the hint again using the same `guideId` so an expired or replaced record cannot be applied from stale state.
- Applying updates only `startsOn` and `endsOn`, marks the form as edited so the existing account-bound recovery persists the revised draft, and clears the hint for this guide. It never calls the booking API. A localized status announces that the dates were added and asks the traveller to review them before sending.
- After a successful `201` request acknowledgement and form reset, any remaining hint for this guide is cleared. Failed, pending and uncertain requests keep their existing recovery behavior and do not change or resubmit the request automatically.
- The component does not modify the existing server payload construction. Start date, optional end date, party size and message continue to come solely from the traveller-visible form fields when the traveller explicitly submits.

## 9. Safeguards and failure behavior

- No hint is created until a saved device trip's matched guide link actually navigates. Closing the unsaved-edit dialog with Continue editing writes and consumes nothing.
- Applying a hint only changes local form fields. The booking request is still sent only by the traveller's explicit button action and still needs an authenticated account.
- Availability is checked only by the existing submit flow. Applying an unavailable date range shows the existing overlap behavior; it never reserves the dates.
- A hint that expires or becomes past while the guide is open is rejected and removed where safe on the next read, including when applying. A malformed or mismatched record never renders an action or throws into booking recovery. A valid mismatched record remains available to its own guide in the tab.
- Storage failures do not block planner navigation, sign-in or the existing manual booking form.
- The existing recovery draft and pending command remain authoritative. The action never replaces a pending command, never sends automatically and preserves party size and message.
- The date hint is kept outside journey-flow keys. No `/api/journey-flow` write, guide tracking fragment or metrics result row is added for it. Starter shelf measurement stays disabled; existing legacy measured flows remain unchanged.
- All current holds remain: production promotion on hold, PR #152 untouched and draft, voluntary signup disabled, traveller pilot closed, v2 tracking off, Kinnso.ai and Remix live, SEO migration on hold, booking request-only, payments and paid scans off, and automatic publishing off.

## 10. Acceptance and verification

- Unit tests for the date helper prove an inclusive multi-day end date, a one-day empty end date, month/year rollover, rejection of missing/invalid/past dates, rejection of >30-day range and no hint for non-manual or guide-copy drafts.
- Storage tests prove guide binding and preservation on a mismatched read, the thirty-minute maximum lifetime and expiry boundaries, UTC midnight revalidation, overwrite by a newer shelf click, invalid/unknown/expired record rejection, and graceful behavior when storage throws.
- Planner navigation tests prove no hint is written for an initial preview, a cancelled guard, Continue editing, a direct URL in a tab with no hint or a non-starter account trip. A normal shelf click writes after navigation proceeds. With unsaved edits, Save and leave uses the newly confirmed saved range and Discard unsaved edits uses the previous confirmed range. Only the existing `en` and `zh-HK` shelf client path writes a hint.
- Booking form tests prove the action is absent when signed out, before recovery is ready, when no hint or an expired/mismatched hint exists, or while a pending request exists. Applying fills only the two date fields, preserves party size and message, clears obsolete overlap and invalid-request warnings while retaining unrelated errors, marks the draft for existing recovery, consumes the hint, adds no network request and works in both English and Hong Kong Chinese. Existing booking recovery, idempotency, unavailable-date, duplicate and withdrawal tests remain green.
- Local browser verification covers the complete same-tab path from a saved dated starter trip through the matched guide shelf to the sign-in booking form: no action before sign-in or before save, action after sign-in, apply fills the expected dates without POST, explicit submit sends the existing payload, and reload after sign-in retains a still-valid hint. It also covers an expired hint, a valid mismatched hint that remains available when the tab returns to its original guide, and an ordinary new-tab open that writes no hint and shows no prefill. Only local fixtures and disposable storage are used.
- Verify the date-hint keys never appear in journey-flow storage/events or any booking API request. Verify no database migration, API schema change, email template, scheduled job, route, sitemap, robots, canonical, hreflang or production configuration changed. Starter shelf v2 measurement remains off.

## 11. Release gates

1. Owner approves this design after builder review.
2. Implementation is planned, built and independently reviewed on a separate branch from `bd1be3784`, with no merge or deployment until separate approval.
3. Focused unit and connected browser checks pass on the final revision using local fixtures only.
4. Production rollout and all existing pilot/signup/matching decisions remain separate. This design adds no production flag and opens no booking, payment or tracking capability.
