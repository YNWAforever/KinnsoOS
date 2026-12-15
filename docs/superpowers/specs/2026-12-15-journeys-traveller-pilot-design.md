# Journeys traveller pilot design

Proposed December 15, 2026. The pilot is a follow-up to the [measured trip-intent loop design](2026-12-14-trip-intent-loop-design.md). It uses the existing implementation on `codex/trip-intent-loop-design-20261214` at `29d6b710`.

## Goal

Find out whether a traveller can take a specific place or travel answer into Studio, save a trip they can reopen, and use a relevant creator guide from the saved trip. A small set of invited travellers will exercise the real flow on Journeys. Product feedback from those sessions will guide the first improvements while the separate measurement work continues.

## Rollout choice

| Approach | Trade-off |
|---|---|
| Traveller pilot first | We can observe the planning and guide journey as soon as it passes connected checks. Funnel conversion rates come after the measurement checks pass. |
| Release the full measured loop together | A single launch would include opt-in funnel reporting from the start. It depends on resolving the four outstanding findings and qualifying the combined release. |

The selected approach is a traveller pilot first. The approved seven-day raw retention boundary still applies to the later measurement release.

## Pilot scope

- Start with Hong Kong and Taipei if each city qualifies. Use a reviewed city-to-destination mapping, at least one eligible published creator guide and a verified place or answer entry for each city. Record which entries and guides were checked. If either city lacks that coverage, qualify an alternate using the same criteria or run with the city that qualifies.
- Propose four to six invited travellers, with English and Hong Kong Traditional Chinese account flows represented. Treat the sessions as usability evidence from a small group.
- Use signed-in pilot accounts. Reuse the existing pilot participant registry and verify active traveller membership in the designated run on the server. Require that membership and a qualified pilot destination at the contextual entry, Studio handoff and both matching endpoints. The pilot's device-draft matching request uses the signed-in session, sends only the bounded destination context and keeps the draft on the device. Keep signed-out discovery and its existing planning paths available. Exercise the signed-out flow with fixtures on the protected candidate.
- Keep the trip-intent measurement writer and Operations funnel disabled during the pilot. The pilot must not offer a new v2 journey grant, issue a v2 grant through the consent endpoint, or initiate journey-flow storage or events. Existing analytics preferences, ordinary consent withdrawal and baseline site behavior must keep working. Verify these boundaries independently from the visible feature flags.
- Keep the existing request-only booking path. In protected acceptance, test a request and its retry with approved fixtures. In the pilot, a traveller can choose to submit a genuine request through the existing form. The pilot creates no requests on a traveller's behalf.
- The release affects Journeys only. Keep Kinnso.ai and Remix live, preserve the existing sitemap and canonical policy, and keep SEO migration, payments, paid scans and automatic publishing on hold.

## What a traveller should be able to do

1. Select **Plan this trip** from a pilot place or travel answer. Studio shows the specific place or editorial question and offers an editable starting point. Opening it does not call AI.
2. While signed in to the pilot, choose whether to keep the draft on the device or confirm an account import. A confirmed import shows an **Open saved trip** link. Verify that the saved trip can be reopened and that a failed save preserves the draft.
3. See up to three eligible creator guides for the reviewed destination. A missing or withdrawn match produces an honest empty or unavailable state. The device and account views remain clearly labeled. Guide navigation respects unsaved edits.
4. Open a matching guide and find the request-only path where available. Reopen the same saved trip on a later visit.

In the debrief, record only shared totals and non-identifying usability findings. Record whether participants reached Studio with context, saved a trip, reopened it, and found a guide useful. Record where they needed help and which action was unclear. Keep private trip text and participant details out of the findings. A guide view, a booking-form visit and a submitted request are separate observations.

## Release checks

1. Confirm the reviewed mappings, eligible guide readership and supported language paths on an isolated connected environment. Use reviewed additive migrations and validate the destination and place approvals needed by the pilot. Keep the existing records and authorization rules intact.
2. Exercise the real public-entry-to-shelf path in both account languages on the exact candidate. Include device save and reopen, account import and receipt-driven navigation, guide launch, lost acknowledgement and retry, an unsaved-edit prompt, a withdrawn guide, and a second account denied access to the first account's trip.
3. Verify that signed-out visitors, nonparticipants, removed participants and direct endpoint requests without current membership cannot enter the pilot. Check that nonpilot destinations are excluded and responses containing participant-only controls cannot be reused from a shared cache. Confirm that the existing trip, bookmark and booking request flows remain usable outside the pilot. Confirm zero new journey-flow writes or v2 grants during pilot acceptance.
4. Before any production pilot, verify the exact deployed revision and source archive, the existing sitemap and language alternates, both legacy sites and the procedure for disabling the pilot. If a permission boundary or trip-persistence check fails, stop enrolment and disable pilot entry. Keep saved trips and drafts available through their normal recovery paths.

## What unlocks measurement

Close the four remaining whole-branch findings in parallel with pilot preparation.

1. Stop using the original referral provider for later observations after referral permission is withdrawn.
2. Prevent a stale cross-tab association from surviving an account switch when browser storage is full.
3. Show the completed seven-day empty-match rate with its observed denominator. Missing evidence stays unavailable.
4. Count a confirmed contextual account import that legitimately has no mapped destination. Guide matching still requires an approved destination.

Before enabling measurement, verify all four regressions, review the bilingual v2 notice and privacy disclosure, and verify withdrawal, seven-day raw retention and aggregate finalization on the deployment target. Preserve account and device outcomes separately. Wait for one complete cohort before interpreting conversion rates. The pilot readout can guide usability fixes sooner.

## Decision after the pilot

- If travellers struggle to save or reopen a trip, fix the Studio-to-trip handoff first.
- If travellers save trips but frequently find no useful guide, use the observed coverage gaps to brief creators.
- If travellers open useful guides and choose to submit requests, improve the request handoff within the existing request-only boundary.
