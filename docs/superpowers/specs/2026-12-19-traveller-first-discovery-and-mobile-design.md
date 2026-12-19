# Traveller-first starter discovery and mobile planner experience

Approved direction on December 19, 2026. Design base `802ae7e30` on the Japanese traveller-continuity branch. This document is the design only. Implementation waits for approval of this document.

## Purpose

A traveller can already follow a reviewed starter route into a private device draft, edit it, return to it, see matching guides and optionally carry saved dates into a guide. The connection works, but the internal walkthrough exposed avoidable friction.

On narrow screens the creator action is the full-width orange button and the traveller action is a text link below it. The starter planner shows a long source URL, repeats introductory material and puts confirmation and saving after a long prefilled form. Returning anonymously to `/trips` requires choosing a preview, selecting a title and then choosing to edit the copy.

This phase makes the traveller path the primary public action and keeps the route, source, save and return steps readable and reachable on a phone. It reuses the existing planner, device storage, matching shelf and booking-date handoff. The internal observations are engineering QA and do not establish traveller demand or conversion.

## Goals

- Make planning a private trip the clear primary action on each public starter card while keeping the creator path easy to find.
- Show the reviewed route, directions and original article attribution without making a raw URL the main source label.
- Put consent, saving and return controls where a mobile traveller can reach them without passing through avoidable prefilled fields or fixed navigation.
- Let a returning traveller show saved device trips and continue editing one directly, without exposing titles before an explicit action or requiring an account.
- Preserve English, Japanese, Hong Kong Chinese and Taiwan Chinese starter content, the existing account-language boundary, and the current public crawl boundary.

## Non-goals

- A new public planner route, URL, storage database, stored record shape, API or server write.
- New starter recipes, guide matches, published guide supply or creator tools.
- Automatic saving, automatic account import or automatic display of device-draft titles on page load.
- Japanese or Taiwan Chinese account routes, sign-in, booking forms or creator Studio.
- Changes to the `Plan with Studio` homepage entry, place planning actions or creator starter discovery inside Studio.
- Production promotion, voluntary signup, the traveller pilot, v2 tracking, payments, paid scans, automatic publishing, retiring either older site or starting the SEO migration.

## Constraints

- Opening a starter still saves nothing. A device draft is written only after the traveller explicitly confirms storage and chooses to save.
- Device drafts remain readable by anyone using the same browser. The existing warning stays visible wherever the traveller decides to save or open a copy.
- Existing saved copies must keep working without migration. Source credits, destination defaults, Japanese presentation labels, unsaved-edit protection, account-change handling, deletion, retry behaviour and corrupt-copy handling keep their current rules.
- Public starter cards keep their existing validated recipes, original article links, ordered stop links and localized names. An unavailable or withdrawn source does not become valid through presentation changes.
- The public account mapping stays unchanged. Japanese starter controls continue to use `/en` or `/zh-HK` account routes and `lang="ja"` within the traveller region. Taiwan Chinese starter content keeps its current card presentation and existing planner-language boundary.
- The 415-URL sitemap membership and the robots, canonical and hreflang rules stay unchanged. This design adds no indexable topic and no structured-data claim.
- No new measurement event is introduced. Existing journey calls keep their current consent and feature gates, with v2 off.

## Approaches

Three ways to improve the observed experience were considered.

1. **Traveller-first changes in the existing surfaces.** Reverse the public starter action hierarchy, reorganise the reviewed-route and save sections, and add an explicit saved-device shelf to the existing trips page. This reuses the tested handoff and requires no new route, stored field or crawl decision.
2. **A separate mobile traveller wizard.** A new step-by-step route could be tailored to phones. It would duplicate route validation, consent, local recovery, unsaved-navigation protection, language boundaries and matching handoff. It would also introduce another public URL to classify for indexing.
3. **Visual polish or fewer explicit steps.** Recolouring the existing buttons or tightening spacing is smaller and leaves creator primacy and the indirect return path. Auto-saving, automatically opening a saved draft or listing draft titles on page load would remove clicks by weakening the explicit consent and shared-browser privacy boundaries.

The first approach is chosen because it addresses the observed failures while preserving the behaviour already verified by the connected journey.

## Experience design

The sketches below describe hierarchy and reading order, not final spacing or wording.

### Public starter cards

Starter cards appear on native article pages, matching Place detail pages and filtered Readings views where an eligible reviewed route exists. They share one renderer.

```text
Route title
Original article title ↗
1 First reviewed stop
2 Second reviewed stop
3 Third reviewed stop

[ Plan my trip ]                filled orange, full width

Start a private guide →         quieter creator action
```

- The traveller action becomes the first and only filled primary action in each card. It keeps the existing localized traveller wording, the `starterTripHref` destination and an accessible name that includes the route.
- Put the traveller explanation once beneath the section heading and before the cards. Each primary action references it and the text states that opening saves nothing.
- The creator action stays in each card and keeps its current Studio destination and localized wording. It becomes a secondary link in a quieter row below the primary action. Put the explanation that Studio access and language differ once in muted copy beneath the card group, with each secondary link referencing it.
- The original article title remains the attribution link, and each stop keeps its original link and order. No raw source URL is added to the card.
- DOM and visual order match: route and attribution first, traveller primary action next, creator secondary action last. The primary and secondary links have distinct styling in default, hover, focus and disabled-like explanatory states, without relying on colour alone.
- The authenticated creator shelf already inside Studio is unchanged.

### Reviewed starter planner

The existing planner becomes one clear document: identify the route, review its source and stops, adjust optional details, understand storage, then save or return to saved trips.

The compact reviewed-route summary, optional route-adjustment disclosure and direct save panel apply when a validated starter preview is ready. The same `/workroom/plan` route also serves a blank manual plan, a trip-intent plan and the empty fallback when a starter is unavailable. Those entries keep their current multi-day form, field order and separate `Review itinerary` step. The persistent saved-trips link, responsive action-group styling, focus styling and overflow rules apply across the planner screen without changing those other flows.

```text
Plan my trip
Saved device trips →

City · Route title
Reviewed stops
1 First stop
2 Second stop

How to connect
Directions, when supplied

Source: Original article title ↗
This page saves nothing until you confirm below.

▸ Adjust day and stop names (optional)

Trip title
Start date        Time zone
Trip note

Anyone using this browser can open device drafts.
[ ] I want to save this itinerary and its notes on this device.
[ Save itinerary on this device ]
[ View saved device trips ]
```

- A `Saved device trips` link is available near the top of the planner, including before any edit. The same destination remains available in the save action area after a save.
- The reviewed-route summary shows the route title and city once, followed by the numbered stops and a separately labelled directions list when the reviewed starter supplies directions. Directions remain visibly distinct from stops. Wide layouts may place these lists side by side, and narrow layouts stack them.
- The source is represented by its localized source label and the original article title as the link text. The full URL remains the link target and remains in the persisted source credit, but is not printed as the label. The link opens in a new tab so checking the original does not replace unsaved edits. An external-link cue has an accessible label.
- For a reviewed starter, the already prefilled `Day title` and `Stops, one per line` inputs move into an accessible disclosure labelled as optional route adjustments. The summary already shows their values. The inputs remain present, populated and editable when opened, so exact wording and stop order can still be changed before saving. A blank manual plan keeps its full multi-day form because it has no starter summary.
- Trip title, optional start date, time zone and note remain visible. Destination-aware time-zone defaults and an explicit edit to that field keep their current behaviour. The note explains that the source credit is prepended and counts toward its limit.
- The storage section follows the trip note in normal document flow. It contains the shared-browser warning, the existing explicit confirmation checkbox and the existing primary save action. The save button is disabled until confirmation is checked and is described by the confirmation requirement and busy state.
- On narrow screens the primary save action and the return action are full-width, separated rows in a visually distinct action group. The design does not add a second fixed action bar because the existing mobile navigation already occupies a fixed bottom layer. Actions stay above that layer and remain visible with a virtual keyboard open.
- The move from the edit form to the saved editor keeps the existing same-page behaviour. On a confirmed save, the saved status is announced and brought near the top of the editor, and focus lands on the editor heading or saved status so removing the form button does not discard the keyboard position.
- Empty, unavailable, validation-error and retry states remain beside the action they concern. A failed save never clears the traveller's input or replaces the previous saved copy.

The planner accepts the values already supplied by `StarterTripPreview`, including `articleTitle`, `articleUrl`, `title`, `city`, stops and directions. No new persisted field is needed. The existing form keeps the stored source credit, and account import therefore keeps the same attribution.

### Returning to a saved device trip

The existing `/trips` page becomes the direct return destination for device drafts as well as account trips. One `Saved on this device` shelf becomes the only device-draft listing on this page and replaces the standalone `Preview device-only drafts` sequence.

```text
Saved on this device
Anyone using this browser can open these copies.

[ Show saved trips ]

After that explicit action:

Route or trip title             3 days · Start date when set
[ Continue editing ]            opens the existing device editor
Review for account import →     opens the existing preview and confirmation
```

- When no account trip ID is open, `/trips` contains the `Saved on this device` section. For a signed-out traveller it appears before the account sign-in prompt. For a signed-in traveller the existing account trip area stays first and the device section follows it. The section is reachable without signing in in both cases.
- The page does not read or display stored draft titles on load. The traveller first chooses `Show saved trips`, preserving the current shared-browser privacy protection. After that explicit choice, the page lists copies accepted by the existing device-draft validator, showing title, day count and start date when set.
- Each valid copy has a direct `Continue editing` action. It opens the existing `GuestPlanner` implementation and editor for that copy without creating a second copy, importing it, calling an account endpoint or sending a booking. The accessible button name includes the trip title so several drafts are distinguishable.
- Each copy also has a secondary `Review for account import` action. That action opens the existing preview for the chosen copy. A signed-in traveller then confirms the import. A signed-out traveller sees the existing sign-in-and-return-to-preview path. The separate `Preview this device’s current demo account` control for sample data stays where it is.
- Editing and saving reuse the current `GuestPlanner` status, readback, retry, account-change and unsaved-dialog behaviour. Returning to the list shows the updated copy. Deletion remains inside the existing editor and confirmation dialog.
- The import path keeps its explicit preview, owner confirmation and import action. A Japanese draft opened for editing continues to show Japanese editor, shelf and unsaved-dialog labels while the surrounding `/trips` shell, list controls and import confirmation stay in the account language.
- Storage errors leave original records in place. Copies rejected by existing validation are not shown as valid or silently deleted. A missing or withdrawn source does not remove or block a saved device copy, matching the current recovery promise.

### Matching guides and booking-date handoff

These relationships stay tied to the saved, confirmed device copy. They do not move to the public starter card or the saved-trip list.

- After a save, the existing matching-guide shelf remains on the device editor with its current loading, empty, partial, unavailable and retry states. The closed matching control still hides the shelf, and the traveller can continue using the draft.
- Opening a matching guide from a saved device shelf keeps the current explicit same-tab navigation rule. If that confirmed copy carries usable dates, the existing booking-date hint is written for that guide at the same moment and an empty date range clears the old hint. Listing or opening a saved draft does not write a booking-date hint.
- The guide form still requires the traveller to submit any booking request. No booking is sent, no paid action starts and no order is created by discovery, saving, returning or opening a guide.
- Source withdrawal, guide withdrawal and missing published supply keep their current empty or refused states. No new guide is invented to fill a starter.

## State, locality and privacy

- `GuestTrip`, the IndexedDB store name and validator stay compatible. No existing record is rewritten merely because the UI changed.
- The outer page is always in its current account language. Original route and article text stays in its authored language and keeps language markup. Japanese traveller labels remain bounded to the planner, device editor, shelf and unsaved dialog as they are today.
- Public card text is localized in the four current card locales: English, Japanese, Hong Kong Chinese and Taiwan Chinese. The existing localized traveller and creator labels are retained unless a layout change needs a shorter equivalent. No translation substitutes a different route name or source title.
- Listing device copies performs only the existing local reads after an explicit click. It does not add network activity, account state or journey measurement. The later editor and shelf keep their existing network calls and feature gates.
- No new focusable control is introduced without a visible focus style and a touch target matching the existing 44-pixel minimum. Headings remain nested under the planner heading and status and validation messages keep live-region semantics without duplicating announcements.
- Responsive rules use the existing narrow breakpoint and intrinsic sizing. No fixed-width source URL, button or list column may cause horizontal scrolling at 360 × 800 or 390 × 844. Content reflows at 200% zoom without clipping actions or hiding consent.

## Measurement and search boundaries

- The work is presentation and local navigation inside existing routes. It adds no URL to the sitemap, no new indexable text section, no new canonical or hreflang target and no new robots exception.
- Public starter copy, link order and actions must continue to describe the same real routes and original sources. The original article and place links remain crawl-visible and semantic.
- No journey event, counter or AI-discovery payload is added. Existing measurement stays off unless separately configured and consented, and v2 remains off throughout this phase.

## Acceptance

Checks run on a clean local build with a disposable, verified database only where the existing connected flow requires one. Production and hosted data stay untouched.

- On native article, matching Place detail and filtered Readings surfaces, English, Japanese, Hong Kong Chinese and Taiwan Chinese starter cards show the traveller action first in DOM, tab and visual order. It has the primary orange treatment, the correct localized accessible name, the unchanged `starterTripHref` and the trip note. The creator action remains visible below with its unchanged Studio destination and explanation.
- Original article attribution, stop order, stop names, stop links and route validation are unchanged. A Studio creator still sees the dedicated reviewed-starter shelf.
- At 360 × 800, 390 × 844 and a desktop viewport, the starter planner shows the route title and city, numbered stops, separate directions and a linked article title with no printed raw source URL. The document width does not exceed the viewport. Keyboard and touch orders are logical, controls meet the touch-target rule and focus is clearly visible.
- On a reviewed starter, the optional route-adjustment disclosure is closed initially, opens with the prefilled day title and stop input, and its edits are included when saving. Blank manual, trip-intent and unavailable-starter plans keep their existing multi-day fields and `Review itinerary` step. The source label, directions and time-zone fields stay accurate in each supported language.
- Opening a starter writes nothing. Save remains unavailable until explicit storage confirmation is checked. The shared-browser warning is present, the save action is visible above fixed navigation in normal flow, and no new overlay covers the form or virtual keyboard.
- A confirmed save preserves the stored source credit, opens the existing editor, announces the saved state near the top and lets the traveller reach the saved-device list from the planner. A failed or unconfirmed save retains input and the earlier local copy.
- On `/trips`, no device-draft titles are displayed before `Show saved trips` is chosen and there is only one device-draft listing. After it is chosen, signed-out and signed-in travellers can open a valid copy with `Continue editing` without an account, edit and save it, reload the browser and still find the updated copy. `Review for account import` opens the existing preview, and import still requires the existing confirmation and sign-in when signed out. Corrupt copies remain untouched.
- A Japanese saved copy restores Japanese editor, shelf and unsaved-dialog labels while the outer trips shell follows the account language. English and Hong Kong Chinese copies keep their current labels. Older records without a presentation language still open.
- Matching guides appear and refuse the same cases after editing or returning to a saved draft. Opening a matching guide with confirmed saved dates still reaches the booking form with that date hint, and opening a guide without usable dates clears it. No booking, payment, upload or account import happens automatically.
- Account changes, unsaved-navigation prompts, concurrent edits, storage-quota failures, deletion confirmation and duplicate-save recovery keep their current outcomes around the restructured controls. A withdrawn or unavailable source leaves the traveller's saved copy accessible.
- With v2 off there are no journey writes or new event types. No public URL set, sitemap membership, robots rule, canonical, hreflang or structured-data contract changes. The exact sitemap remains the approved 415 paths.
- No production deployment, hosted migration, feature activation or legacy-site change is part of this work.

## Left to the builder

The builder may choose the component split, whether the saved-device shelf is extracted or integrated with the current import panel, spacing values, the exact disclosure wording, and how existing CSS tokens express the hierarchy. Preserve the behaviour, privacy, language boundaries, data compatibility and acceptance conditions above. Prefer existing components, copy paths and styles over parallel implementations.
