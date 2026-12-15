# Controlled Production Traveller Pilot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Release a controlled, invited traveller-only pilot on `https://kinnso-os.vercel.app` for Hong Kong and Singapore while journey tracking stays off, then collect enough usability evidence to choose the next product improvement.

**Architecture:** Add reviewed city-level destination records and approvals that reuse the existing guide matching and access checks. Verify public pilot boundaries without credentials, then use the existing Operations registry on a protected preview connected to the hosted Supabase project. Activate the designated real run on production only after the hosted schema, release rehearsal and cohort are ready. Pause or remove the pilot configuration to close access while retaining account data.

**Tech Stack:** PostgreSQL/Supabase migrations and row-level security, Python standard-library production checks, Next.js on Vercel, GitHub Actions, existing Journeys Operations API/UI and browser acceptance fixtures.

**Spec:** [Controlled production traveller pilot design](../specs/2026-12-15-controlled-production-pilot-design.md)

## Global Constraints

- Use Hong Kong `Q8646` and Singapore `Q334`, with four to six invited required travellers and an English plus Hong Kong Traditional Chinese mix.
- Keep `KINNSO_JOURNEY_FLOW_ENABLED=false`. Do not grant v2 consent or write journey-flow events during the pilot.
- Keep Kinnso.ai and Remix live. Keep SEO migration, payments, paid scans, automatic publishing and booking automation on hold. Booking remains request-only.
- Do not put participant names, emails, invite codes, private notes, raw trip text, screenshots, credentials or raw observations in Git, the source archive or chat.
- Treat PR #142 and the follow-up software changes as separate approvals. Merge, production deployment, hosted migrations, enabled pilot configuration and real invitations each require an explicit owner approval for that stage.
- Use additive migrations. Never reset, reseed or broadly clean the shared hosted project. Do not invent restore guarantees.
- Preserve existing destination associations and guide records. Fail closed on ambiguous city matching or pre-existing mapping conflicts.
- Complete the real run only when four to six eligible required travellers remain and all seven manual checks pass with current evidence. Otherwise record the gap honestly.
- Preserve existing collaboration and walk pilots, request history, bookmarks, saved trips and device recovery when the traveller pilot is paused or closed.

## Review Focus

The migration and verifier tests must cover these failure modes first:

1. Existing district-linked attractions must retain their destination association when the new city mapping reuses those attraction rows.
2. A second published destination matching `Hong Kong` or `Singapore` must abort the mapping instead of guessing a guide destination.
3. Signed-out or outside visitors must never receive contextual Plan links, while the release verifier must distinguish closed mode (`403`) from configured pilot mode (`401`) on the guide shelf endpoint.
4. A v2 consent acceptance attempt during the pilot must return `403`, set no cookie and leave no grant.
5. Redirects to another origin, malformed targets, hidden contextual anchors or unexpected consent cookies must fail the bounded release verifier without echoing sensitive response content.

## File Structure

| File | Responsibility |
|---|---|
| `supabase/migrations/20261216090000_kinnso_traveller_pilot_cities.sql` | Add the reviewed Hong Kong and Singapore full-city destinations, anchors, approvals and reviewed attraction memberships without moving existing records. |
| `apps/journeys/tests/integration/traveller-pilot-cities.test.mjs` | Exercise the mapping migration from an empty state and from pre-existing district-linked places, plus ambiguity failure. |
| `apps/journeys/scripts/source-manifest.json` | Package the mapping migration and its integration test in corresponding source. |
| `scripts/verify-traveller-pilot-production.py` | Credential-free bounded checks for the signed-out pilot boundary and the configured closed/pilot state. |
| `scripts/verify_traveller_pilot_production_test.py` | Owned HTTP fixture tests for the production boundary verifier. |
| `.github/workflows/journeys.yml` | Run the new verifier tests in PR verification. |
| `scripts/journeys-workflow-test.mjs` | Pin the new CI test command. |
| `docs/operations/controlled-traveller-pilot-runbook.md` | Public operating procedure and approval gates with no private data. |
| `.local-private/journeys-seo-20261214/traveller-pilot-production-record.md` | Ignored operator record populated from the runbook template for this rollout. |
| `.local-private/journeys-seo-20261214/traveller-pilot-observation-readout.md` | Ignored group-total observation and decision record for the sessions. |

---

### Task 1: Reviewed City Destination Mapping

**Files:**
- Create: `supabase/migrations/20261216090000_kinnso_traveller_pilot_cities.sql`
- Create: `apps/journeys/tests/integration/traveller-pilot-cities.test.mjs`
- Modify: `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Consumes: `public.destinations`, `public.places`, `public.kinnso_trip_destination_approvals`, `public.kinnso_world_place_cities`, `public.destination_id(public.guides)` and `public.trip_match_city(public.guides)`.
- Produces these exact reviewed rows:

| City | Destination | Anchor place |
|---|---|---|
| Hong Kong | `id=0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e`, `slug=hong-kong`, `name=Hong Kong`, `match_terms={Hong Kong}`, `status=published`, `sort_order=1000` | `id=bd48e2c9-155f-4b7c-bc5d-25ca1af872b3`, `name=Hong Kong`, `timezone=Asia/Hong_Kong`, `provider=manual`, `provider_place_id=wikidata:Q8646`, `status=active`, `destination_id` equal to the Hong Kong destination |
| Singapore | `id=45561dec-59fc-4311-bf85-4e08eb1b0697`, `slug=singapore`, `name=Singapore`, `match_terms={Singapore}`, `status=published`, `sort_order=1001` | `id=f3fb3dc1-9957-4435-bc38-0a5b596cdb6e`, `name=Singapore`, `timezone=Asia/Singapore`, `provider=manual`, `provider_place_id=wikidata:Q334`, `status=active`, `destination_id` equal to the Singapore destination |

The reviewed attraction memberships are `3af0653c-6581-5936-a774-9677579e1e4f / Q2900726 / Q8646` for Victoria Peak Garden and `902c7717-af27-580d-b516-28d69efd2b18 / Q17750009 / Q334` for Bayfront Bridge. Approval rows bind each city to its anchor place and corresponding destination. Existing attraction `destination_id` values and all existing destination rows stay untouched.

- [ ] **Step 1: Write the failing mapping integration test**

Create `apps/journeys/tests/integration/traveller-pilot-cities.test.mjs` using the target-verifying `docker exec ... psql` pattern from `tests/integration/pilot-control-room.test.mjs`. Read the migration file and strip only its outer `begin;` and trailing `notify pgrst, 'reload schema'; commit;` so the test can run the migration inside one outer transaction that always rolls back.

Add these cases:

```text
test('migrates reviewed city mappings and preserves pre-existing district associations')
test('aborts migration when a second published destination matches Hong Kong')
```

For the first case, inside `begin ... rollback`:

```sql
-- Remove only rows seeded by this migration, then model the pre-migration state.
delete from public.kinnso_trip_destination_approvals where city_qid in ('Q8646','Q334');
delete from public.kinnso_world_place_cities where place_id in (
  '3af0653c-6581-5936-a774-9677579e1e4f', '902c7717-af27-580d-b516-28d69efd2b18');
delete from public.places where id in (
  'bd48e2c9-155f-4b7c-bc5d-25ca1af872b3', 'f3fb3dc1-9957-4435-bc38-0a5b596cdb6e',
  '3af0653c-6581-5936-a774-9677579e1e4f', '902c7717-af27-580d-b516-28d69efd2b18');
delete from public.destinations where id in (
  '0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e', '45561dec-59fc-4311-bf85-4e08eb1b0697');

-- Create disposable district records that already own the two reviewed attractions.
-- Give both attraction rows destination_id = the disposable district destination.
-- Execute the stripped migration.
-- Assert both new city destinations, anchors, approvals and memberships match the
-- table above, while both reviewed attraction destination_id values remain the
-- disposable district UUID and the district destination is unchanged.
-- Insert disposable published guides whose city values are 'Hong Kong' and
-- 'Singapore'. Assert public.destination_id(guide) returns the matching new city
-- destination for each and never the district destination.
```

For the second case, run one `begin; ... rollback;` SQL script that first removes the migrated rows, inserts a conflicting additional published destination whose `name` is `Hong Kong`, executes the stripped migration with `ON_ERROR_STOP=1` and expects the psql process to fail with `TRAVELLER_PILOT_CITY_MATCH_AMBIGUOUS`. Connection termination must roll back the fixture.

- [ ] **Step 2: Run the test and verify it fails**

Run from `apps/journeys` against the verified disposable target:

```powershell
node --env-file=.env.test --experimental-strip-types --test --test-concurrency=1 tests/integration/traveller-pilot-cities.test.mjs
```

Expected: FAIL because the migration file and mapped rows do not exist.

- [ ] **Step 3: Implement the migration**

Create `supabase/migrations/20261216090000_kinnso_traveller_pilot_cities.sql` with one transaction. Use a `DO` block that:

1. Verifies a destination ID or slug match is either absent or exact. Insert missing expected destinations with the values above and `published_at='2026-12-15T00:00:00Z'`, null description and hero image.
2. Inserts or verifies each anchor place by the fixed ID and `(provider, provider_place_id)`. Raise `TRAVELLER_PILOT_CITY_CONFLICT` if an existing row is not active/manual or has a different destination.
3. Inserts missing reviewed attraction places with the exact world-data IDs, names, timezones, provider identities and `status='active'`. When an attraction already exists, verify its ID/provider identity/status and leave its `destination_id` and all other columns unchanged.
4. Inserts the two approval rows and two membership rows. On conflict, verify the existing row has the exact expected IDs/QIDs rather than silently accepting a different mapping.
5. Checks the published destination predicate used by `destination_id(guides)` for normalized `hong kong` and `singapore`. There must be exactly one published match for each label and it must be the expected new destination ID. Otherwise raise `TRAVELLER_PILOT_CITY_MATCH_AMBIGUOUS`.

Do not `UPDATE` or `DELETE` any existing destination, place, alias, guide or membership. End with `notify pgrst, 'reload schema';` and `commit;`.

- [ ] **Step 4: Register the mapping migration and test for corresponding source**

In `apps/journeys/scripts/source-manifest.json`:

```json
"tests/integration/traveller-pilot-cities.test.mjs" in "files",
"tests/contracts/20261216090000_kinnso_traveller_pilot_cities.sql":
  "supabase/migrations/20261216090000_kinnso_traveller_pilot_cities.sql" in "repositoryFiles"
```

Apply the migration to the verified disposable database or restart its fresh fixture, then rerun the focused integration test. Expected: both cases PASS and the second ends in `ROLLBACK`.

- [ ] **Step 5: Run packaging and integration checks**

```powershell
node --env-file=.env.test --experimental-strip-types --test --test-concurrency=1 tests/integration/traveller-pilot-cities.test.mjs
python -m unittest discover -s tests -p source_package_test.py
```

Expected: mapping tests PASS and source package tests PASS with only the existing platform skip.

- [ ] **Step 6: Commit**

```powershell
git add -- supabase/migrations/20261216090000_kinnso_traveller_pilot_cities.sql apps/journeys/tests/integration/traveller-pilot-cities.test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "Map reviewed traveller pilot cities"
```

### Task 2: Credential-Free Production Pilot Boundary Verifier

**Files:**
- Create: `scripts/verify-traveller-pilot-production.py`
- Create: `scripts/verify_traveller_pilot_production_test.py`
- Modify: `.github/workflows/journeys.yml`
- Modify: `scripts/journeys-workflow-test.mjs`

**Interfaces:**
- Consumes: the deployed Journeys origin and existing `/api/public-guides/matched` and `/api/telemetry/consent` boundary behavior.
- Produces: `python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state closed|pilot` and a JSON report with `status`, `state`, `observedAt`, `scope`, and checks. Exit `0` means every boundary passed. Nonzero means fail closed.

- [ ] **Step 1: Write the failing verifier tests**

Create `scripts/verify_traveller_pilot_production_test.py` with a local `ThreadingHTTPServer` fixture and inspect a `verify(args, report)` function from the new script. Add these cases:

```text
test_closed_state_keeps_pages_clean_and_returns_forbidden_for_the_shelf
test_configured_pilot_state_keeps_signed_out_shelf_unauthorized
test_contextual_link_or_successful_v2_consent_fails_closed
test_api_outcome_headers_or_set_cookie_mismatch_fails_closed
test_foreign_redirect_and_unapproved_origin_fail_without_following
test_report_contains_no_response_body_cookie_or_credentials
```

The fixture must exercise these exact released paths:

```text
GET /en/places/cities/q8646
GET /zh-HK/places/cities/q8646
GET /en/places/cities/q334
GET /zh-HK/places/cities/q334
GET /en/places/q2900726
GET /zh-HK/places/q2900726
GET /en/places/q17750009
GET /zh-HK/places/q17750009
GET /api/public-guides/matched?destinationId=00000000-0000-4000-8000-000000000001&cityId=Q8646
POST /api/telemetry/consent
```

Assertions:

- Every page returns `200`, HTML, and no parsed anchor whose same-origin path is `/en/workroom/plan` or `/zh-HK/workroom/plan` with `planSource`.
- The shelf GET returns `403` in `closed` state and `401` in `pilot` state. Both must include `private`, `no-store` in `Cache-Control` and `Cookie` in `Vary`.
- The consent POST sends `{"accepted":true,"version":"v2"}` with `Origin` equal to the tested origin. It must return `403`, no `Set-Cookie` header, and a JSON failure with `code="FORBIDDEN"`.

- [ ] **Step 2: Run the tests and verify they fail**

```powershell
python -m unittest discover -s scripts -p verify_traveller_pilot_production_test.py -v
```

Expected: FAIL because the verifier script does not exist.

- [ ] **Step 3: Implement the bounded verifier**

Create `scripts/verify-traveller-pilot-production.py` using only Python's standard library. Model its transport, target allowlist and output shape on `scripts/verify-journeys-production.py`.

Requirements:

- Accept only `https://kinnso-os.vercel.app` or an explicit loopback HTTP origin above port 1024 when `--allow-loopback` is set. Reject credentials, paths, queries and fragments.
- Define `verify(args, report)`. Use no redirect handler, proxy handler `{}`, a 15-second timeout and a 4 MiB response bound.
- Parse anchors with `html.parser.HTMLParser` instead of substring matching. Check same-origin contextual links only in parsed anchor elements.
- Check response headers case-insensitively. Read JSON only from the bounded body and include only fixed status/check strings in the report.
- Fail if the consent denial has any `Set-Cookie` header, or if `state` is not `closed` or `pilot`.
- Print one JSON report and return exit code `0` on PASS, `1` on a failed check.

- [ ] **Step 4: Wire the verifier tests into PR verification**

In `.github/workflows/journeys.yml` `verify` job, add:

```yaml
- name: Traveller pilot production boundary contracts (owned HTTP fixture)
  run: python -m unittest discover -s ../../scripts -p verify_traveller_pilot_production_test.py -v
```

Add a contract in `scripts/journeys-workflow-test.mjs` asserting the `verify` job contains that exact test invocation.

- [ ] **Step 5: Run the new and existing verifier contracts**

```powershell
python -m unittest discover -s scripts -p verify_traveller_pilot_production_test.py -v
python -m unittest discover -s scripts -p verify_journeys_production_test.py -v
node --test scripts/journeys-workflow-test.mjs
```

Expected: all tests PASS. No deployed target is contacted by these fixture tests.

- [ ] **Step 6: Commit**

```powershell
git add -- scripts/verify-traveller-pilot-production.py scripts/verify_traveller_pilot_production_test.py .github/workflows/journeys.yml scripts/journeys-workflow-test.mjs
git commit -m "Verify traveller pilot production boundary"
```

### Task 3: Operator Runbook and Private Evidence Templates

**Files:**
- Create: `docs/operations/controlled-traveller-pilot-runbook.md`
- Create ignored: `.local-private/journeys-seo-20261214/traveller-pilot-production-record.md`
- Create ignored: `.local-private/journeys-seo-20261214/traveller-pilot-observation-readout.md`

**Interfaces:**
- Consumes: the approved design, Task 1 mapping IDs, Task 2 verifier CLI and the existing private facilitator session guide.
- Produces: a repeatable public procedure and private records with explicit approval checkpoints and group-total reporting.

- [ ] **Step 1: Write the public runbook**

Create `docs/operations/controlled-traveller-pilot-runbook.md` with these sections:

```text
1. Authority and stop conditions
2. Candidate, environment and approval record
3. Hosted backup, read-only inventory and migration ledger
4. Closed release checks
5. Protected preview and synthetic rehearsal
6. Real run, invitations and production activation
7. Session facilitation and daily control checks
8. Return checks and group readout
9. Manual evidence and completion
10. Pause, shutdown, rollback and data preservation
11. Next-phase decision
```

Include the exact production configuration table from the design, the distinction between `closed` and `pilot` verifier states, the four-to-six active traveller gate, the seven manual check codes, and the rule that missing evidence stays `NOT_RUN` or unavailable.

Include read-only SQL templates for:

- hosted migration ledger and current pending candidate versions;
- published destinations matching `Hong Kong` and `Singapore`;
- anchor, approval, membership and reviewed-place rows;
- guide rows for `91675a00-7666-482a-9576-18a5f518b3fc` and `c4380b8f-c23a-48e0-ac72-d0a7c652949b`, their public visibility and `public.destination_id(guide)`;
- counts for pilot runs, pilot participants and journey-flow events.

Include the exact backup result fields, migration commands, environment switches, HTTP verifier commands and pause/close steps. Use named placeholders only. Do not include real contacts, codes, invite delivery details or credentials.

- [ ] **Step 2: Create the private production record and observation readout**

In the main checkout's ignored `.local-private/journeys-seo-20261214` directory, create:

- `traveller-pilot-production-record.md` from the runbook record template, with blank fields for candidate SHA, source archive hash, approvals, backup, migration ledger, inventories, mappings, rehearsal/real run IDs, notices and owners, configuration switches, activation/closure and verification outputs.
- `traveller-pilot-observation-readout.md` with blank group columns for reached Studio, device save, account import, reopened trip, guide opened, guide useful, request form reached, genuine request submitted and return visit. Include language, city, denominator and `NOT_OBSERVED` notes.

Keep both files outside Git and the source archive.

- [ ] **Step 3: Check the runbook and private templates for placeholders only**

```powershell
rg -n "TBD|TODO|@example\.test|sb_secret_|eyJ" docs/operations/controlled-traveller-pilot-runbook.md .local-private/journeys-seo-20261214/traveller-pilot-production-record.md .local-private/journeys-seo-20261214/traveller-pilot-observation-readout.md
```

Expected: no output. The guide/destination UUIDs belong in release checks and private records, not in the generic runbook.

- [ ] **Step 4: Commit only the public runbook**

```powershell
git add -- docs/operations/controlled-traveller-pilot-runbook.md
git commit -m "Document controlled traveller pilot runbook"
```

### Task 4: Review Software, Publish the Candidate and Prove Closed Production

**Files:**
- No new source files.
- Modify privately: `.local-private/journeys-seo-20261214/traveller-pilot-production-record.md`

**Interfaces:**
- Consumes: Tasks 1–3, draft PR #142 at reviewed head `966d6198`, the owner's production release approval and the current live Vercel/Supabase configuration.
- Produces: a clean deployed main commit with all candidate code and the pilot closed, plus recorded closed-state evidence.

- [ ] **STOP: Obtain explicit owner approval naming the candidate merge/deployment scope before running this task.**

Do not merge, deploy or change production environment variables without that in-conversation approval.

- [ ] **Step 1: Publish and review the follow-up software changes**

After approval to publish code, push the design, plan, mapping and verifier branch, open a draft pull request to `main`, and wait for green CI and independent review. Merge PR #142 only within its approved scope. Rebase the follow-up draft pull request on the resulting `main`, rerun checks and merge it only after approval for that merge.

Record both PR numbers, the follow-up head and the resulting production `main` commit in the private production record. That final production commit is the only accepted candidate SHA.

- [ ] **Step 2: Verify closed production configuration before deployment**

Use the authorized Vercel project settings for `kinnso-os`:

```text
KINNSO_TRAVELLER_PILOT_RUN_ID = absent
KINNSO_TRAVELLER_PILOT_CITY_IDS = absent
KINNSO_TRIP_INTENT_PUBLIC_ENABLED = absent or false
KINNSO_JOURNEY_FLOW_ENABLED = false
```

Record the existing production capability list and the current loop/matching values privately. Preserve unrelated live behaviour and do not enable the traveller pilot yet.

- [ ] **Step 3: Deploy the candidate and verify its source and boundaries**

Ensure normal production deployment serves the candidate SHA, redeploying the same SHA after configuration-only changes if necessary.

```powershell
python scripts/verify-journeys-production.py --expected-sha <CANDIDATE_SHA>
python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state closed
```

Expected: both PASS. Save their JSON in the private record.

Capture the production sitemap body hash, URL count and `robots.txt` hash privately. Expected: 415 sitemap URLs and the same URL membership, canonical and hreflang baseline. Check `https://www.kinnso.ai/zh-tw` and `https://remix-kinnso-web.vercel.app` return their normal pages.

- [ ] **Step 4: Record the closed baseline and stop before database changes**

Update the private record with approval references, candidate SHA, source archive hash, closed verification results, sitemap/robots hashes, legacy-site results and current production backup authorization status. Stop here until the owner separately approves hosted schema work.

### Task 5: Back Up and Upgrade the Shared Hosted Project

**Files:**
- No source files.
- Modify privately: `.local-private/journeys-seo-20261214/traveller-pilot-production-record.md`

**Interfaces:**
- Consumes: Task 4 closed candidate, the verified hosted Supabase project, the reviewed migrations and explicit database-change approval.
- Produces: the hosted migration ledger through `20261216090000`, reviewed mappings and baseline-preservation evidence.

- [ ] **STOP: Obtain explicit owner approval for the hosted Supabase backup and migration application.**

If production `main` changed after Task 4, restart the candidate verification. Do not apply a different revision.

- [ ] **Step 1: Create and record a provider backup or restore point**

Using the authorized Supabase project controls, create an on-demand backup or verified PITR restore point. Record its ID or timestamp, creation time and provider-reported status. If the project provides no createable recovery evidence, stop before migration.

- [ ] **Step 2: Capture read-only production inventory**

Using the authorized operator connection, run the runbook's read-only SQL and record only aggregate/catalog evidence privately:

- hosted migration ledger and exact pending migrations from the candidate;
- existing published destination IDs, slugs, names and match terms relevant to Hong Kong/Singapore;
- current reviewed attraction rows, IDs, statuses, provider identities and `destination_id`;
- current memberships and approvals for `Q8646` and `Q334`;
- the two reviewed guide rows, versions, creator status/public profile and public visibility;
- current pilot-run, participant and journey-flow event counts.

Stop if a reviewed guide is not eligible/openable, a public attraction is missing or inactive, or existing destination matching would make the new mapping ambiguous.

- [ ] **Step 3: Dry-run and apply the exact pending migration stream**

Run the linked migration-list/dry-run procedure from the runbook with the reviewed candidate migration files. Confirm the pending list contains only migrations from this candidate, ordered through `20261216090000_kinnso_traveller_pilot_cities.sql`.

After checking the dry run and fresh backup ID, apply those exact migrations through the approved Supabase linked migration command. Do not reset, seed or clean shared data. If any client outcome is unknown, stop and inspect the ledger read-only before taking another action.

- [ ] **Step 4: Verify hosted schema, mappings and preserved records**

Re-run read-only SQL and the provider migration ledger query. Expected:

- every pending candidate migration is recorded through `20261216090000`;
- Hong Kong and Singapore destination, anchor, approval and membership rows match Task 1 exactly;
- both reviewed attractions keep their pre-migration `destination_id`;
- both reviewed guides are still published/eligible and `public.destination_id(guide)` returns the new city destination for each;
- no pilot run or journey-flow count changed unexpectedly.

Record the results. If any query fails, keep the pilot closed and stop for investigation. Restore from backup only under separate explicit authorization.

### Task 6: Rehearse, Create the Real Run and Activate Production

**Files:**
- No source files.
- Modify privately: `.local-private/journeys-seo-20261214/traveller-pilot-production-record.md`

**Interfaces:**
- Consumes: the Task 4 candidate, Task 5 hosted mappings, approved notices/owner references/private channel and two disposable accounts plus four to six approved real travellers.
- Produces: one completed synthetic rehearsal, one running real traveller run and a production pilot available only to the designated active cohort.

- [ ] **STOP: Obtain explicit approval for production pilot activation and real invitations before proceeding.**

Confirm the private record has the approved notice versions/digests, support/privacy/alert owner references and private channel. Missing or invented references stop the rollout.

- [ ] **Step 1: Deploy a protected preview of the exact candidate to the hosted backend**

Create a Vercel preview deployment from the candidate SHA connected to the same hosted Supabase project. Keep deployment protection enabled. Use preview-only or protected configuration for:

```text
KINNSO_ENABLED_CAPABILITIES = existing production capabilities + pilot
KINNSO_TRIP_INTENT_LOOP_ENABLED = true
KINNSO_TRIP_GUIDE_MATCHING_ENABLED = true
KINNSO_JOURNEY_FLOW_ENABLED = false
KINNSO_TRIP_INTENT_PUBLIC_ENABLED = false
KINNSO_TRAVELLER_PILOT_RUN_ID = absent until the rehearsal run exists
KINNSO_TRAVELLER_PILOT_CITY_IDS = absent until the rehearsal run exists
```

Production remains in the closed Task 4 state.

- [ ] **Step 2: Complete the production-backend synthetic rehearsal**

On the protected preview, sign in as an authorized Operations member and create a synthetic `traveller` run with candidate SHA and production environment origin. Add two required traveller slots using the disposable acceptance accounts, configure the approved notices and owner/channel references, move to recruiting, claim invitations, accept current notices, activate slots and move to running.

Set the protected preview's `KINNSO_TRAVELLER_PILOT_RUN_ID` to the rehearsal run and `KINNSO_TRAVELLER_PILOT_CITY_IDS=Q8646,Q334`, then redeploy that preview at the same candidate SHA. Verify the exact-run path through the application on the protected preview. The rehearsal does not use v2 tracking and writes no journey-flow event. Verify signed-out, outsider, nonpilot-city, pause, withdrawal and replacement denials using only the disposable accounts. Resume and complete the synthetic run; it needs no manual checks. Record the completed rehearsal run ID privately.

- [ ] **Step 3: Create and configure the real run while access is still closed**

Using the protected preview Operations workflow, create a `real` `traveller` run for the same candidate SHA and production origin. Reference the completed synthetic rehearsal. Configure the current approved notices, owner references and private channel, then add four to six required traveller slots. Leave the run in draft/recruiting and issue no invitation code until production configuration is ready.

- [ ] **Step 4: Activate the designated real-run configuration on production**

Set production configuration for the real run:

```text
KINNSO_ENABLED_CAPABILITIES = existing production capabilities + pilot
KINNSO_TRAVELLER_PILOT_RUN_ID = <real run UUID>
KINNSO_TRAVELLER_PILOT_CITY_IDS = Q8646,Q334
KINNSO_TRIP_INTENT_LOOP_ENABLED = true
KINNSO_TRIP_GUIDE_MATCHING_ENABLED = true
KINNSO_JOURNEY_FLOW_ENABLED = false
KINNSO_TRIP_INTENT_PUBLIC_ENABLED = false or absent
```

Deploy the same candidate SHA with these environment values. Run:

```powershell
python scripts/verify-journeys-production.py --expected-sha <CANDIDATE_SHA>
python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state pilot
```

Expected: both PASS, with no signed-out CTA and v2 consent still denied without a cookie.

- [ ] **Step 5: Invite and activate the approved cohort**

Through production Operations, generate one-time invitations and deliver each through the approved private channel. Travellers claim their own invitations, accept the current notices and are activated. Never paste invite codes into chat, shell history, logs or repository files.

After all current slots are active and consenting, move the real run to `running`. Confirm with the Operations snapshot that four to six required travellers are eligible and no content or collaboration records exist.

- [ ] **Step 6: Verify live access and pause/resume before the first session**

Check signed-out, outsider and nonpilot-city denial with the production verifier and disposable/no-participant request. With an active participant's cooperation or scheduled setup check, confirm the mapped entry appears in their account language, reaches Studio and shows the mapped guide shelf.

Use Operations to pause the running real run briefly. Confirm contextual actions and matching return `403`, while an already saved trip still opens through the ordinary trip page. Resume `running` and confirm pilot access returns. Record the verification times and zero journey-flow delta. If any boundary fails, pause the run and stop.

### Task 7: Facilitate, Read Out and Close the Pilot

**Files:**
- No source files.
- Modify privately: `.local-private/journeys-seo-20261214/traveller-pilot-observation-readout.md`
- Modify privately: `.local-private/journeys-seo-20261214/traveller-pilot-production-record.md`

**Interfaces:**
- Consumes: the running real pilot, the private facilitator sheet and only non-identifying group observations.
- Produces: a private group-total readout, registry manual checks, an honestly closed run and a next-phase recommendation.

- [ ] **Step 1: Run the observed sessions and return checks**

Follow the facilitator sheet for the planned fourteen-day window. Record one observation per traveller per step where observed, using `NOT_OBSERVED` for gaps. Ask for a return check two to seven days after each first session. Keep names, contacts, trip text, notes and codes out of the readout and chat.

- [ ] **Step 2: Monitor the pilot and preserve the tracking boundary**

Check Operations health, auth failures, pilot access errors and service availability daily. Keep a support/privacy contact ready. Check that `KINNSO_JOURNEY_FLOW_ENABLED` remains false, v2 requests remain denied and the journey-flow table count has not increased. Pause the run immediately on a suspected access or privacy failure.

- [ ] **Step 3: Record manual evidence only when performed**

For a real completion, all seven checks must have current evidence and an opaque reference:

```text
traveller_usability
privacy_support
alert_owner
physical_ios
physical_android
voiceover
nvda
```

Record a check only after the named review occurred. Leave unperformed checks as `not_run`; never fabricate evidence or a pass result.

- [ ] **Step 4: Complete or close the run honestly**

If four to six eligible required travellers remain and all seven checks pass, set the real run to `completed` through Operations. Otherwise pause or cancel it and record which exact gate was unmet. Confirm the pilot endpoints are denied after completion, pause or cancellation.

- [ ] **Step 5: Read out and recommend the next phase**

From the private group totals, report the invited denominator, counts reaching each observed step, assistance needed, recovery without help and the first repeated blocker. Use the design's decision table to recommend one next action: fix save/import/reopen, creator coverage, request handoff, or a separate measured/wider release. Do not claim conversion rates, revenue or search impact from this pilot.

- [ ] **Step 6: Remove production pilot configuration and verify closure**

After the readout is captured, remove the pilot run/city variables and `pilot` capability from production, set `KINNSO_JOURNEY_FLOW_ENABLED=false` and `KINNSO_TRIP_INTENT_PUBLIC_ENABLED=false`, restore the recorded pre-pilot loop/matching capability values and unrelated capability list, and redeploy the same main SHA. Run:

```powershell
python scripts/verify-journeys-production.py --expected-sha <CANDIDATE_SHA>
python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state closed
```

Expected: both PASS. The sitemap/robots hashes remain at the recorded baseline, legacy sites remain live and no journey-flow event was written. Saved participant trips and ordinary account data remain available through normal Journeys access.

- [ ] **Step 7: Final private record and next-phase handoff**

Update the private production record with the completion/cancellation result, manual-check outcomes, production shutdown time, final public baseline and next-phase recommendation. Confirm `git status --short` is clean on the release branch and no ignored private evidence was force-added.
