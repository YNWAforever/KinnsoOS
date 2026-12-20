# Japanese traveller continuity and destination-aware planner defaults

Approved direction on December 19, 2026. Design base `7f7a98427` on the connected-journey branch. This document is the design only. Implementation waits for approval of this document.

## Purpose

A Japanese traveller can open a reviewed starter, plan and save a private device trip, then return and edit that trip with Japanese controls. The planner suggests the destination city's time zone when a reviewed starter supplies one. English and Hong Kong Chinese trips keep their current labels. Existing saved trips keep their stored time zone.

The connected journey rehearsal found two frictions. Japanese route text opened an English planner and an English recovery screen. A device set to Asia/Singapore suggested that zone for Nara, one hour behind Asia/Tokyo.

## Approaches

Three ways were considered.

1. Keep the existing account URLs and render Japanese labels for the starter planner and the saved device trip. Japanese starters already open `/en/workroom/plan?starter=...&lang=ja`. The account workspace currently serves English and Hong Kong Chinese. This covers the planning and return flow without opening the rest of the account workspace in Japanese.
2. Add Japanese account routes such as `/ja/workroom/plan` and `/ja/trips`. The route guard, account locale type, sign-in, bookings and creator workspace would all need Japanese support. That is a later localization phase.
3. Translate only the first planner screen and leave the saved-trip return in English. A traveller who comes back to edit the trip would meet the same language break the rehearsal recorded.

The owner approved the first approach.

## Language boundary

Japanese labels apply when the validated starter language is `ja`, and later when a saved device trip carries that presentation language. The account locale stays `en` or `zh-HK`. Sign-in, account import confirmation, booking requests, creator Studio and the surrounding account chrome stay in the account language.

Traditional Chinese starters keep the current Chinese fallback. Other public languages that already open the English account route keep English labels. This phase adds Japanese only.

The planner region and the Japanese device editor use `lang="ja"` so assistive technology announces those controls in Japanese. The surrounding page language stays the account language.

The first render of a Japanese starter uses Japanese labels. The page does not paint English controls and then replace them after the browser loads.

## Japanese continuity

On a Japanese starter, these surfaces use Japanese text.

- The planner heading, unavailable-route message, field labels, day controls, source-credit note, storage confirmation, save status, validation errors and the link back to saved device trips.
- The device editor shown immediately after save, including title, date, time zone, stops, private notes, schedule fields, move and remove controls, save, delete and status messages.
- The matching guide shelf for that trip, including the heading, loading, empty, partial, unavailable, retry, author and language-not-recorded text.
- The unsaved-device-draft dialog while that Japanese planner or editor is open.

After save, the traveller can open `/en/trips`, preview device drafts and choose the Japanese trip. The trips page heading, preview controls and account import confirmation stay in English. Once that Japanese trip is open for editing, the editor, shelf and unsaved-draft dialog use Japanese.

A saved Japanese device trip stores an optional presentation language of `ja`. The device reader keeps a valid value and ignores any other value without discarding the trip. Trips saved before this change have no presentation language and keep the account-language labels. Account import does not send the presentation language. The imported account trip follows the account language.

Guide links from a Japanese shelf may keep the existing `/ja/g/...` address. Opening a guide does not change the booking form language in this phase.

My call: a Japanese shelf uses the Japanese public guide address. If the saved device trip has dates, opening that guide still writes the existing date hint. The booking form stays in the account language. Keeping the shelf on English guide links would send a Japanese traveller to the English guide page.

## Destination time zone

A reviewed starter preview includes the destination city's time zone from the reviewed city record. Nara uses `Asia/Tokyo`. Hong Kong uses `Asia/Hong_Kong`. Kuala Lumpur uses `Asia/Kuala_Lumpur`.

When the planner opens from that starter, the initial time zone is the destination zone if it passes the existing time-zone check. If the city record has no usable zone, the planner uses the device zone, then `UTC`.

The traveller can still edit the field. A later device-zone update must not replace a destination default or a value the traveller has already typed. Saving stores the zone shown at save time.

Reopening a saved trip uses the stored zone. The planner does not reset it to the destination or the device.

A blank manual itinerary with no starter keeps the current device default.

The destination default applies to every reviewed starter, including English and Hong Kong Chinese starters. Date-only booking handoff keeps its own calendar rules.

## Saved data and matching

Saving still requires the existing storage confirmation. The source credit stays at the start of the private note. Matching still uses the saved destination and city. A Japanese shelf uses the same matched-guide endpoint and the same closed-control refusal.

The presentation language stays on the device copy. It is not a public URL parameter on the saved-trip page, and it is not written into journey measurement.

## Non-goals

- Japanese account routes, Japanese sign-in, Japanese booking forms and Japanese creator Studio.
- Changing the traveller and creator button order on starter cards.
- Changing starter recipes, guide matching, booking submission or source credits.
- Production promotion, voluntary signup, the traveller pilot, v2 tracking, payments, paid scans, automatic publishing or the SEO migration.
- Retiring `kinnso.ai` or the Remix site.

## Acceptance

On a local build, with the device zone set to Asia/Singapore:

- A Japanese Nara starter shows Japanese planner controls and suggests `Asia/Tokyo`.
- The Japanese planner labels are present in the first page response.
- A Japanese Kuala Lumpur starter shows Japanese planner controls and suggests `Asia/Kuala_Lumpur`.
- Saving, reopening from `/en/trips` and editing that trip keeps Japanese editor and shelf labels, and keeps the saved time zone.
- An English starter and a Hong Kong Chinese starter keep their current labels and receive the destination time zone.
- A saved trip from before this change still opens, with its stored time zone and the current account-language labels.
- Editing the time zone before save keeps the edited value.
- The closed matching control still hides the shelf and keeps the saved trip usable.
- Opening a matching guide from a Japanese shelf with saved dates still carries those dates into the booking form, and the booking form stays in English.
- No booking is sent, no v2 journey write occurs, and production stays unchanged.

## Left to the builder

The builder may choose the Japanese wording, the shape of the bounded label tables, and where the presentation language is read, as long as the surfaces and rules above hold. Existing English and Hong Kong Chinese tests stay in place, with new checks for the Japanese return path and the destination default.
