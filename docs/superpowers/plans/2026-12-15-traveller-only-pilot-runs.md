# Traveller-only pilot runs implementation plan

**Goal** — Let Operations run an invited traveller-only Journeys pilot with Hong Kong and Singapore prepared, without weakening existing collaboration and walk pilots.

**Spec** — [Traveller-only pilot runs](../specs/2026-12-15-traveller-only-pilot-runs.md).

## Guardrails

- Keep `KINNSO_JOURNEY_FLOW_ENABLED=false`. Do not alter measurement collection, launch it on production or create real participant records.
- Use additive ordered migrations and rollback-only fixtures for tests. Apply pending migrations only to the identified disposable local target.
- Keep invitations, notices, consent, pause, withdrawal, audit, idempotent retries, owner checks and private responses intact.
- Use Journeys only. Keep Kinnso.ai and Remix live, the SEO migration on hold and paid or automatic-processing features off.

## Task 1 — Registry lifecycle

Add a forward migration after `20261215122000`. Extend the run type and participant slot rules. Give traveller runs their own begin, cohort-ready and completion predicates. Allow optional content-consent configuration only for this mode and require same-type rehearsal evidence for real runs. Add the `traveller_usability` manual evidence type. Extend exact-run access to require the new run type.

Add a rollback SQL lifecycle exercise covering configuration, cross-mode rehearsal rejection, role and cohort rejection, six-slot cap, replacements, invitations, current consent, activation, pause, withdrawal, running and completion gates, manual evidence, audit/retry and existing mode preservation. Update the access SQL fixture to the new run type.

## Task 2 — Operations and traveller contracts

Extend the TypeScript command parser and projected views for `traveller`. Add bilingual blocker copy and readiness evaluation matching the SQL gates. Make `configureRun` content-consent fields optional as a pair and omit them for traveller configuration in Operations. Add a traveller run option, traveller-only participant form and no collaboration/content controls for the new mode. Preserve existing modes.

Extend contract, route and UI tests for counts, roles, current acceptance, checks, projection, optional configuration and old modes.

## Task 3 — Connected acceptance and city preparation

Convert the disposable traveller connected fixture from a collaboration-run workaround to a real `traveller` run with multiple required travellers. Keep its guarded target and exact cleanup. Verify the actual application path in English and Hong Kong Traditional Chinese for both Hong Kong plus Singapore and Hong Kong plus Taipei.

Keep the private Hong Kong and Singapore preparation record and facilitator sheet. Recheck public guide and answer coverage, sitemap/robots parity and the legacy hosts. Do not apply production mappings or invite anyone.

## Task 4 — Review, CI and draft PR

Run focused tests, the unit suite, type checking, lint, the production source archive/build, guarded integration, connected Chromium and the public-entry browser suite on the final commit. Have a separate read-only reviewer inspect the run lifecycle, UI and acceptance evidence. Address blocking findings.

Publish the exact clean revision on a `codex/` branch and open a draft pull request to `main` for CI. Investigate workflow outcomes and fix in-scope failures. Do not merge, enable the production pilot or alter the legacy projects.
