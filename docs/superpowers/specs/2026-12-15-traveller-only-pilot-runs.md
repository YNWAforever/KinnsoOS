# Traveller-only pilot runs

Approved December 15, 2026. This extends the [traveller pilot design](2026-12-15-journeys-traveller-pilot-design.md) so Operations can recruit a small invited cohort without inventing creator or merchant participation.

## Purpose

The December 15 inspection found that the existing registry accepts only `collaboration` and `walk` runs. Both require creator and merchant slots, content or field work, and a three-role completion path. The Journeys traveller pilot needs its own run type while preserving the registry's invitations, current notices, audit records, retry protection, pause and withdrawal controls.

The pilot target remains four to six invited travellers. Local acceptance uses disposable data. This change does not enrol real participants or qualify the production backend.

## Behaviour

Operations can create a `traveller` run for a synthetic rehearsal or real participation. Traveller runs accept only traveller participants in the required traveller cohort. Creation, configuration, invitations, consent, activation, pause, resumption, cancellation, withdrawal and completion continue through the existing audited commands.

| Stage | Synthetic rehearsal | Real participation |
| --- | --- | --- |
| Configure | Participation and privacy notices, owner references and private channel. No content consent is requested. | The same fields, plus a completed synthetic traveller rehearsal on the exact candidate release |
| Recruit | At least two required traveller slots, with up to six current slots | At least four required traveller slots, with up to six current slots |
| Run | Every current required traveller is linked, active and accepted the current consent | The same, with at least four distinct eligible travellers |
| Complete | At least two eligible travellers remain. Manual checks are not required for a disposable rehearsal | At least four eligible travellers remain and all seven real-run checks pass with current evidence |

Withdrawn slots do not count toward the current limit. Operators can add a replacement after a withdrawal so a roster can recover during recruitment or execution. Only currently active and consenting required travellers count toward the cohort minimum. An unaccepted, paused or withdrawn slot cannot silently satisfy it.

## Real-run checks

Every real traveller run has these manual checks, recorded through the existing opaque evidence mechanism.

- `traveller_usability` confirms the observed traveller exercise and its disposition.
- `privacy_support` and `alert_owner` confirm privacy support and escalation ownership.
- `physical_ios`, `physical_android`, `voiceover` and `nvda` confirm the device and assistive-technology review.

A passing manual result requires current evidence created after the run started and a short non-identifying observation. Missing expected checks fail closed. Synthetic rehearsals do not require these operational attestations.

## Access and boundaries

The existing pilot access RPC now requires a running `traveller` run and active current consent from a required traveller. Being a traveller in a collaboration or walk run grants no access to this pilot. Destination mapping, exact-run membership, private responses, normalized guide shelves and request-only booking stay enforced by their current layers.

The feature is available on Journeys only. Journey measurement remains off for the pilot, including the existing override for accidental or partial configuration. Keep Kinnso.ai and Remix live, the SEO migration on hold, and payments, paid scans and automatic publishing off. Publishing a draft PR and running CI do not activate the feature in production.

## City preparation and release

Hong Kong `Q8646` and Singapore `Q334` are the proposed city pair. Public English and Hong Kong Traditional Chinese content and guides were inspected, but full-city destination approvals and a qualifying production run remain deployment checks. Real mappings must attach the existing active attractions to unambiguous active destinations without replacing existing district associations.

Before invitations, the approved operator records the candidate commit and archive, completes the same-type rehearsal on the target release, verifies a supported real run, maps the two cities, pins the real notices, completes the checks and arranges a controlled rollout with pause and rollback. No raw invite codes, contact details, traveller notes or private acceptance records belong in the source archive.
