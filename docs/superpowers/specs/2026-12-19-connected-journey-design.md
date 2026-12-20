# Connected traveller journey and internal dogfooding

Approved scope on December 19, 2026. Local integration base `2991c847b` includes the agent catalogue, private guest planner, matching shelf and booking date handoff.

## Purpose

Prove a traveller can find a starter, review and save a private trip, return to it, and choose whether to submit a booking request. Exercise the application, real local authentication and database together. Keep existing component and failure simulations for edge cases. Record observed friction and functional defects privately as internal QA. External demand and human usability require separate evidence.

## Approaches

The owner chose connected integration and internal dogfooding first. This exercises the handoffs that the Nara home fixture currently simulates. A Japanese planner would make two of the routes more accessible. Attraction-level matching would improve guide relevance. Both are follow-up product decisions. The existing matcher selects by destination, so a city match alone cannot prove relevance to a particular route.

## Rehearsal

Use a fresh verified local database and the existing application entry points. Run a closed configuration as a control and a separate loopback-only matching configuration with disposable inventory. In both, keep pilot membership, interest signup and v2 tracking disabled. Use the reviewed starter inventory and local Places, and scope all inserted guides, accounts and requests to the run. Use the real approved destination mapping for Hong Kong where available. Preserve all pre-existing rows. Keep credentials, identities, itinerary text, raw logs and reports out of Git and distributable archives.

| Journey | Starting point | Expected experience |
| --- | --- | --- |
| Nara, Japanese, desktop | Read-only MCP and JSON catalogue | Identical traveller route, Japanese stops in the English planner, device save and reopen, matching guide, same-tab authentication, optional date application, one explicit request, status and withdrawal |
| West Kowloon, Hong Kong Chinese, mobile | Public article or Place | Localized entry, save, return, appropriate disposable guide, interrupted request, recovery and duplicate-safe retry |
| Kuala Lumpur, Japanese | Public starter | Guest saves and reopens an editable trip even when the mapped city has zero eligible guides |
| Closed control | A mapped starter with an eligible fixture | A saved trip remains usable and the closed endpoint refuses access to guide matches |

Inspect mobile layout and keyboard interaction on the actual flows. Record what happened, severity, reproduction steps and remaining evidence gaps. A missing topic-specific guide in the December 17 review stays a supply gap even when a disposable guide passes. Automated runs count as internal engineering QA. Never represent them as staff or external participants.

## Acceptance

Run from a clean, identified local build. Observe the real requests, signed-in return path and database state. No booking before explicit submission. A lost acknowledgement may be simulated only after the real server has persisted the request. Verify recovery and one underlying row. No trip notes in public links or starter confirmation, no v2 journey writes, no paid service or public publication. Close test-owned resources and verify cleanup. Keep production promotion, the SEO migration and hosted SQL on hold, both older sites live, payments, paid scans and automatic publishing off, and PR #152 separate. Any integration beyond this local branch needs a separate decision.
