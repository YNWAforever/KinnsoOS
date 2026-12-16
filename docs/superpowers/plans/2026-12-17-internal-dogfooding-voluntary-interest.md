# Internal Dogfooding and Voluntary Pilot Interest Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run a disciplined internal QA pass on the parked traveller flow, then prepare an off-by-default account-first way for future users to voluntarily register interest in a future pilot.

**Architecture:** Internal dogfooding uses a private synthetic Operations run and protected preview with no real-traveller claim. Voluntary interest is a private `kinnso_internal.pilot_interest` row keyed to the authenticated account, a reviewed bilingual noindex page, narrow APIs and a read-only active-Operations roster. The feature stays disabled until approved notice content and a future contact process exist.

**Tech Stack:** PostgreSQL/Supabase SQL and RPC, Next.js route handlers and React client components, existing account/session and Operations authorization, Node tests, rollback-only SQL fixtures, Playwright connected browser tests, GitHub Actions and Vercel configuration.

**Spec:** [Internal dogfooding and voluntary pilot interest design](../specs/2026-12-17-internal-dogfooding-voluntary-interest-design.md)

## Global Constraints

- Production pilot settings and v2 tracking remain off. `KINNSO_JOURNEY_FLOW_ENABLED=false`, public trip intent stays absent or false, and no journey-flow or discovery events are written by pilot interest.
- Keep Kinnso.ai and Remix live. Keep the 415-URL sitemap, canonical and hreflang baseline and robots allowlists unchanged. The interest route is `noindex, nofollow`.
- Internal dogfooding is internal QA. It never completes a real run, supplies external demand evidence or counts toward four-to-six real travellers.
- Interest is voluntary and account-authenticated. It never enrolls a traveller, creates invitations or pilot rows, books, pays, publishes or grants preview access.
- Store no email copy, name, raw IP, trip text, marketing source or free-form message in `kinnso_internal.pilot_interest`. Only active Operations may read the minimal roster through the authorized RPC/API.
- Withdrawal remains available when the public feature is disabled or notice configuration is invalid. A withdrawn row is a minimal concurrency tombstone and never appears in current totals.
- Draft notice copy cannot be enabled in production. Final bilingual notice text, version and digest require privacy-owner approval. Approved contact delivery is a separate launch prerequisite.
- Never put real participant details, staff personal trip content, invite codes, credentials, private reports or raw observations in Git or source archives.
- No production enablement, hosted migration application or production pilot activation is part of implementing this plan. Those remain separate approvals.

## Review Focus

1. A stale delayed `join` must never recreate interest after a withdrawal, and a deliberate new opt-in must still work with the current revision.
2. An authenticated user must be able to withdraw during a public feature outage or notice change, without obtaining anyone else's data.
3. A notice edit between display and submit must return `NOTICE_CHANGED` without accepting the old displayed notice.
4. Internal QA opt-ins using a preview notice must never appear in production totals or roster pages.
5. The interest route and actions must stay out of the sitemap and tracking counters while the disabled API returns no partial writes.

## File and Responsibility Map

| File or artifact | Responsibility |
| --- | --- |
| `supabase/migrations/20261217090000_kinnso_pilot_interest.sql` | Private interest table and authenticated self-service and active-Operations RPCs |
| `supabase/tests/pilot_interest.sql` | Rollback-only schema, concurrency, withdrawal, notice and Ops authorization fixtures |
| `apps/journeys/lib/pilot-interest/notice.ts` | Bilingual notice content contract, draft-production guard, version/digest validation and canonical digest |
| `apps/journeys/lib/pilot-interest/contracts.ts` | Strict language, status and command parsers and safe response projections |
| `apps/journeys/lib/contracts/capabilities.ts` | Add the off-by-default `pilotInterest` capability |
| `apps/journeys/lib/pilot-interest/repository.ts` | Typed RPC calls for own status/actions and Operations roster |
| `apps/journeys/app/api/pilot-interest/route.ts` | Authenticated session status and bounded same-origin actions |
| `apps/journeys/app/api/ops/pilot-interest/route.ts` | Active-Operations read-only paginated roster endpoint |
| `apps/journeys/app/[locale]/pilot-interest/page.tsx` | Noindex bilingual landing route and metadata |
| `apps/journeys/app/[locale]/pilot-interest/PilotInterestPanel.tsx` | Accessible signed-out/signed-in explanation, unchecked opt-in, explicit language, status, renewal and withdrawal |
| `apps/journeys/app/travel/AccountCenter.tsx` | Show an enabled discovery link or an existing-interest withdrawal card |
| `apps/journeys/app/travel/OpsPilotInterest.tsx` | Read-only roster with current total, language filter and bounded pagination |
| `apps/journeys/app/travel/OpsWorkspace.tsx` and `Workbench.tsx` | Gate and wire the Operations interest view |
| `apps/journeys/tests/pilot-interest.test.mjs` | Unit coverage for notice, parsers and enabled/disabled configuration |
| `apps/journeys/tests/e2e/pilot-interest.spec.ts` | Connected browser acceptance using isolated accounts |
| `.github/workflows/journeys.yml` and `scripts/journeys-workflow-test.mjs` | Run SQL fixtures and browser evidence in CI |
| `apps/journeys/scripts/source-manifest.json` | Include every new packaged source file and migration-test mapping |
| `docs/operations/pilot-interest-runbook.md` | Disabled default, activation, notice update, roster, withdrawal and rollback procedure |
| Ignored private `internal-dogfooding-*` records | QA plan, issue log and report. Never committed or packaged |

---

### Task 1: Prepare the private internal dogfooding pack

**Files:**
- Create privately under the ignored operator directory: `internal-dogfooding-20261217/plan.md`, `issue-log.md`, `report.md`

**Interfaces:**
- Consumes: Approved design Sections 6 and 9, frozen candidate `596a5837`, protected preview workflow and private pilot records.
- Produces: A private execution pack. No runtime code changes.

- [ ] **Step 1: Record the internal-only scope**

Write the scope, tester/facilitator private references, frozen revision, environment, imaginary trip data rule and the statement that all findings are internal QA. Do not name participants in chat or tracked documents.

- [ ] **Step 2: Define the issue columns and exit report**

The issue log records: opaque finding ID, severity `P0|P1|P2|P3`, language, device/input method, journey step, expected result, observed result, help offered, recovered unaided, evidence reference, owner and status. The report groups open counts by severity and journey step and lists retest outcomes.

- [ ] **Step 3: Execute the approved QA pass**

Only after owner approval, create a new synthetic traveller run for the frozen candidate and bind the protected preview. Run the tasks in design Section 6.3 using internal accounts and imaginary trips. Do not submit external requests. Stop on P0. Keep production and the real run closed.

---

### Task 2: Add the private interest table and transactional RPCs

**Files:**
- Create: `supabase/migrations/20261217090000_kinnso_pilot_interest.sql`
- Create: `supabase/tests/pilot_interest.sql`
- Modify: `.github/workflows/journeys.yml`, `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Consumes: the authenticated actor ID verified by the Next.js API, active `kinnso_ops_members` membership for roster reads and the trusted server database role.
- Produces:
  - `kinnso_internal.pilot_interest(user_id,status,revision,chosen_language,notice_version,notice_digest,created_at,updated_at)`.
  - `public.get_kinnso_pilot_interest(p_actor uuid) returns jsonb`.
  - `public.apply_kinnso_pilot_interest(p_actor uuid, p_action text, p_expected_revision bigint, p_language text default null, p_notice_version text default null, p_notice_digest text default null) returns jsonb`.
  - `public.get_kinnso_ops_pilot_interest(p_actor uuid, p_notice_version text, p_notice_digest text, p_language text default null, p_limit integer default 25, p_offset integer default 0) returns jsonb`.

- [ ] **Step 1: Write the failing rollback-only SQL fixtures**

Create `supabase/tests/pilot_interest.sql` using the transaction and assertion pattern of `traveller_run_lifecycle.sql`. Cover:

```text
no direct anon/authenticated/service table access
authenticated browser roles cannot execute interest RPCs directly
own no-row GET returns status none revision 0
join at expectedRevision 0 stores en or zh-HK and current notice at revision 1
second join at stale revision 0 fails revision_conflict with no duplicate
updateLanguage needs matching current notice and current revision
notice renewal at current interested revision stores new version/digest and increments revision
withdraw clears language/version/digest, sets status withdrawn and increments revision
delayed join at old revision after withdrawal fails revision_conflict and row stays withdrawn
deliberate join at withdrawn revision restores interested status at a higher revision
repeated withdraw at resulting withdrawn revision returns same state
another authenticated user sees and changes only their own row
active Operations roster returns only interested rows matching supplied current notice
withdrawn rows, stale-notice rows and internal-QA-version rows are excluded from production roster
non-Operations and inactive Operations receive forbidden
account deletion cascades to the interest row
```

Add the SQL test command to the `connected` job beside existing rollback-only fixtures and pin it in `scripts/journeys-workflow-test.mjs`. Register the migration mapping and test in `source-manifest.json`.

- [ ] **Step 2: Run the fixture and verify RED**

Run from the repository root after local migrations start:

```powershell
docker exec -i supabase_db_kinnso-v3 psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres < supabase/tests/pilot_interest.sql
```

Expected: FAIL because the table and RPCs do not exist. On another local project, use its verified target and recorded ownership marker.

- [ ] **Step 3: Implement the additive migration**

Create the internal table with one primary key per `auth.users(id) on delete cascade`, monotonic positive `revision`, status `interested|withdrawn`, language `en|zh-HK`, lowercase 64-hex digest, nonblank trimmed version and updated timestamps. Add a check requiring all three interest fields for `interested` and all three null for `withdrawn`. Enable RLS as defense in depth and revoke all direct table privileges from public, anon and authenticated.

Implement RPCs as `security definer set search_path=''` with explicit execution grants only to the trusted server role, never to anon or authenticated browser sessions. Each RPC requires the verified actor UUID supplied by the server API and confirms that actor exists in `auth.users`. Validate all arguments and state transitions atomically with row lock or unique constraint. Map conflicts to stable messages `revision_conflict`, `notice_changed`, `invalid_interest_action`, `invalid_language`, `invalid_notice` and `forbidden`. The Operations roster checks active `kinnso_ops_members` membership for the supplied actor at the database boundary, caps `p_limit` at 50 and returns a current total plus `nextOffset`. It returns only the minimal roster fields and current notice matches. No raw IP or contact details are stored in the interest table.

- [ ] **Step 4: Run the fixture and verify GREEN**

Run the command from Step 2 and the existing traveller pilot SQL fixtures. Expected: all pass with exit `0`.

- [ ] **Step 5: Commit the schema task**

```powershell
git add -- supabase/migrations/20261217090000_kinnso_pilot_interest.sql supabase/tests/pilot_interest.sql .github/workflows/journeys.yml scripts/journeys-workflow-test.mjs apps/journeys/scripts/source-manifest.json
git commit -m "add private voluntary pilot interest registry"
```

---

### Task 3: Define notice, language and capability contracts

**Files:**
- Create: `apps/journeys/lib/pilot-interest/notice.ts`
- Create: `apps/journeys/lib/pilot-interest/contracts.ts`
- Create: `apps/journeys/tests/pilot-interest.test.mjs`
- Modify: `apps/journeys/lib/contracts/capabilities.ts`, `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Consumes: `Environment` and existing capability mode contract.
- Produces: `PilotInterestLanguage`, `PilotInterestNotice`, `pilotInterestNotice(env)`, `canonicalPilotInterestNoticeDigest(notice)`, `parsePilotInterestAction(value)`, `projectPilotInterestState(row, activeNotice)` and `'pilotInterest'` in `capabilities(env)`.

- [ ] **Step 1: Write failing unit tests**

In `tests/pilot-interest.test.mjs` cover:

```text
explicit languages en and zh-HK accepted, locale guesses and other values rejected
notice version is trimmed, 1 to 120 characters, digest exactly lowercase 64 hex
canonical bilingual digest changes when either language's approved notice text changes
draft-version notices never resolve in production
enabled capability requires backend plus literal pilotInterest plus valid notice for its environment
unauthorized/disabled capability is unavailable by default
action parser accepts only bounded join/updateLanguage/withdraw objects and required revisions/fields
projection reports none, interested-current, interested-stale, withdrawn and hides no other user's data
```

Run `npm test --workspace=@kinnso/journeys -- --test-name-pattern="pilot interest"` or from `apps/journeys` the focused `node --experimental-strip-types --test tests/pilot-interest.test.mjs`.

Expected: FAIL because the modules do not exist.

- [ ] **Step 2: Implement the notice contract and parsers**

In `notice.ts`, export immutable bilingual draft content marked with a `draft-` version. Compute its digest from a deterministic UTF-8 canonical representation containing language, version and ordered paragraphs. `pilotInterestNotice(env)` resolves a notice only when `KINNSO_ENABLED_CAPABILITIES` contains literal `pilotInterest` and `KINNSO_PILOT_INTEREST_NOTICE_VERSION` matches an included notice. It always returns `null` for draft versions when `KINNSO_ENVIRONMENT==='production'`. Approved final content replaces the draft through reviewed change after privacy approval.

In `contracts.ts`, implement strict plain-object parsing with exact allowed keys, bounded strings and non-negative safe integer revisions. For `join` and `updateLanguage` require language, notice version and digest. Withdrawal accepts revision without requiring notice fields. Projection returns only status, revision, chosen language when interested, notice match flag and active public notice metadata when available.

Modify `capabilities.ts` to include `pilotInterest` as a private connected capability only when backend is configured, the literal capability is enabled and a non-null notice resolves. It remains unavailable by default and does not affect `pilot`, `telemetry`, `booking`, `payment` or other capabilities. Import the notice resolver without creating a runtime cycle.

- [ ] **Step 3: Run the focused unit test and verify GREEN**

Run `node --experimental-strip-types --test tests/pilot-interest.test.mjs` from `apps/journeys`, then `npm run typecheck`. Expected: all focused tests pass and types succeed.

- [ ] **Step 4: Commit the contract task**

Stage only the two new modules, their test, capability file and source manifest update. Commit as `define voluntary pilot interest contracts`.

---

### Task 4: Implement authenticated user and Operations APIs

**Files:**
- Create: `apps/journeys/lib/pilot-interest/repository.ts`
- Create: `apps/journeys/app/api/pilot-interest/route.ts`
- Create: `apps/journeys/app/api/ops/pilot-interest/route.ts`
- Create: `apps/journeys/tests/pilot-interest-api.test.mjs`
- Modify: `apps/journeys/lib/api/server.ts` and `apps/journeys/scripts/source-manifest.json`

**Interfaces:**
- Consumes: Task 2 RPCs and Task 3 contracts.
- Produces: `GET|POST /api/pilot-interest` and `GET /api/ops/pilot-interest`.

- [ ] **Step 1: Add failing API contract tests**

Test the pure route/helper boundaries with injected RPC results for:

```text
signed-out GET and POST return 401
authenticated browser sessions cannot call private RPCs directly; API uses the trusted server role to pass the verified actor and server-owned notice
GET returns own current state while feature disabled, allowing an existing interested user to see withdrawal
join/updateLanguage return 503 while disabled or notice invalid, without calling the write RPC
withdraw calls withdrawal RPC even while public capability is disabled or notice invalid
invalid JSON, extra fields, wrong types, non-same-origin and arbitrary userId/email are rejected before RPC
notice version/digest not equal to active approved notice returns 409 NOTICE_CHANGED without write
revision_conflict from RPC returns 409 CONFLICT and exposes no database detail
Ops endpoint requires ops capability and active Operations RPC, validates language/limit/offset and never mutates
all responses are private no-store with Vary Cookie and logs contain no account identifier or notice body
```

Add `NOTICE_CHANGED` to the typed error-code union and mapping without changing existing error codes. Run `node --experimental-strip-types --test tests/pilot-interest-api.test.mjs`. Expected: FAIL because routes/helpers are absent.

- [ ] **Step 2: Implement the repository and user route**

`repository.ts` wraps the three RPCs with narrow typed input/output and surfaces only stable error codes. It uses a server-only Supabase client with the trusted server database key for RPC calls, after the ordinary API context has verified the browser session and actor. Never accept an actor ID from the request body or return the server key or raw RPC errors to the client.

For `/api/pilot-interest`, authenticate with existing ordinary `auth` context so a signed-in user can read/withdraw when `pilotInterest` is disabled. Use `boundedBody`, exact-key validation, same-origin writes and the existing private reply/failure headers. Derive user identity only from session through the RPC. For `join` and `updateLanguage`, check feature/notice availability then require echoed `noticeVersion` and `noticeDigest` to exactly equal active notice before calling the transactional RPC. `withdraw` never requires notice configuration. Return only projected own state. Do not call telemetry, discovery counter, events or email functions.

- [ ] **Step 3: Implement the Operations endpoint**

Authenticate with `apiContext(request,'ops')`. Require `pilotInterest` connected and an active notice or return `503`. Accept only `language` when `en|zh-HK`, bounded integer `limit` default 25 max 50, and non-negative `offset`. Call `get_kinnso_ops_pilot_interest` with server-owned active version/digest. Return `{items,total,nextOffset}`, where each item contains only account ID, display/email identity needed for approved contact, chosen language, notice version and updated timestamp. No writes, export or send action.

- [ ] **Step 4: Verify API checks and typecheck**

Run focused API tests, the Task 3 tests and `npm run typecheck`. Expected: all pass with no payload or credentials in output.

- [ ] **Step 5: Commit the API task**

Stage only repository, routes, tests, shared error mapping and source manifest. Commit as `add voluntary pilot interest APIs`.

---

### Task 5: Build the bilingual landing and account-center interest controls

**Files:**
- Create: `apps/journeys/app/[locale]/pilot-interest/page.tsx`
- Create: `apps/journeys/app/[locale]/pilot-interest/PilotInterestPanel.tsx`
- Modify: `apps/journeys/app/travel/AccountCenter.tsx`, `apps/journeys/app/travel/Workbench.tsx`, `apps/journeys/scripts/source-manifest.json`
- Test: extend `apps/journeys/tests/pilot-interest.test.mjs` with rendering/copy contract helpers and add browser coverage in Task 7.

**Interfaces:**
- Consumes: user API, `pilotInterestNotice(env)` and current locale.
- Produces: `/{en,zh-HK}/pilot-interest` and signed-in account-center interest card.

- [ ] **Step 1: Write failing render/state tests**

Add pure tests for the state-to-copy view model covering: signed out with sign-up and sign-in links returning to localized page, enabled signed in with unchecked checkbox and no default language, missing language/checkbox blocked locally, interested current showing language controls and withdrawal, interested stale requiring fresh notice opt-in at current revision, withdrawn showing deliberate new opt-in option, disabled with existing interested status showing withdrawal only, and no rendering for disabled with no row. Assert both language dictionaries include all states and no tracking calls.

- [ ] **Step 2: Implement the noindex route and panel**

Create server page with static `metadata` setting `robots: {index:false,follow:false}` and canonical omitted from sitemap. Check active feature/notice; return `notFound()` when unavailable. Render `PilotInterestPanel` with locale, returned by ordinary sign-in or sign-up links using safe `next=/${locale}/pilot-interest`. The panel explains voluntary future interest, displays current approved notice, uses an unchecked checkbox, explicit radio/select with empty initial language, submits only through `/api/pilot-interest`, handles `401`, `NOTICE_CHANGED`, `409` stale revision and `503` by refreshing state and showing honest bilingual status, and allows withdrawal independent of capability.

Keep controls accessible with labels, `aria-live` status for success/errors, keyboard usable focus and no automatic marketing or tracking scripts.

- [ ] **Step 3: Add the account-center discovery and withdrawal card**

Pass `features.pilotInterest===true` from `Workbench.tsx` into `AccountCenter` as `pilotInterestEnabled`. Render a small card or privacy-section link when enabled. Always allow an authenticated existing-interest status read so an interested user retains a withdrawal control when the public feature is disabled. With disabled capability and no row, render nothing. The card links to the localized landing route when enabled.

- [ ] **Step 4: Run focused tests and typecheck**

Run the focused unit tests and `npm run typecheck`, then build the Journeys app locally. Expected: all pass. Production configuration is not changed.

- [ ] **Step 5: Commit the user interface task**

Stage only route, panel, AccountCenter/Workbench changes, test updates and manifest. Commit as `add bilingual voluntary pilot interest flow`.

---

### Task 6: Add the read-only Operations interest roster

**Files:**
- Create: `apps/journeys/app/travel/OpsPilotInterest.tsx`
- Modify: `apps/journeys/app/travel/OpsWorkspace.tsx`, `apps/journeys/app/travel/Workbench.tsx`, `apps/journeys/scripts/source-manifest.json`
- Test: extend `apps/journeys/tests/pilot-interest-api.test.mjs` or add focused pure projection tests.

**Interfaces:**
- Consumes: `GET /api/ops/pilot-interest`, `features.ops` and `features.pilotInterest`.
- Produces: `/{locale}/ops?view=interest` read-only roster.

- [ ] **Step 1: Write failing roster UI model tests**

Cover empty current roster, total count from server, language filter `all|en|zh-HK`, next/previous bounded offset using `nextOffset`, forbidden/unavailable states, no display of withdrawn or stale rows because API never returns them, and no send/export/edit controls.

- [ ] **Step 2: Implement the Operations component and wiring**

Create `OpsPilotInterest` with bilingual heading, explanation that interest is not enrollment, total current count, language filter, rows showing account contact, chosen language, notice version and updated time, and a next-page control. Fetch with same-origin credentials/private no-store. Handle loading, empty, forbidden, unavailable and retry. No automated contact.

In `OpsWorkspace.tsx`, accept `pilotInterestEnabled`, treat `view==='interest'` as a dashboard view, render `OpsPilotInterest` with `enabled={enabled&&pilotInterestEnabled}`, and expose a small link from the Operations navigation when enabled. `Workbench.tsx` passes `features.pilotInterest===true`. The existing pilot control room remains unchanged.

- [ ] **Step 3: Verify typecheck and focused tests**

Run focused tests plus `npm run typecheck` and local build. Expected: pass.

- [ ] **Step 4: Commit the Operations task**

Stage component, wiring, tests and manifest. Commit as `add read-only pilot interest roster`.

---

### Task 7: Add connected acceptance, sitemap and source-package verification

**Files:**
- Create: `apps/journeys/tests/e2e/pilot-interest.spec.ts`
- Create or modify test helper under `apps/journeys/tests/e2e/helpers/` only for isolated accounts and fixtures
- Modify: `.github/workflows/journeys.yml`, `apps/journeys/scripts/ci-evidence.mjs` if needed to include the new browser spec
- Modify: `apps/journeys/scripts/source-manifest.json` for all new packaged files and any migration test mapping

**Interfaces:**
- Consumes: isolated local Supabase/Auth test project and built Journeys app with synthetic notice configuration.
- Produces: end-to-end evidence for the feature and non-regression evidence for public/SEO/pilot boundaries.

- [ ] **Step 1: Write the connected browser acceptance**

Use isolated synthetic accounts, never hosted production data. Cover:

```text
disabled landing route is not found and no account-center link appears
enabled English and zh-HK landing metadata is noindex,nofollow
signed-out user follows ordinary sign-up/sign-in return path to same localized page
unchecked opt-in and unselected language do not submit
explicit en or zh-HK opt-in creates one current row
switching language updates relation and increments revision
changing fixture notice shows stale status and requires explicit fresh opt-in
withdraw clears language/notice and removes account from current roster
withdraw still works after capability is disabled or notice becomes invalid
new deliberate opt-in after withdrawal works at the current revision
a second signed-in account cannot read or modify first account's row
active Operations sees only current-notice rows and language filter/pagination work
non-Operations and inactive Operations cannot fetch roster
internal QA notice rows do not appear in production-notice roster or total
new route is absent from sitemap and pre-existing 415 public URL membership is unchanged
journey-flow event count delta is zero and no v2 consent cookie is issued by interest actions
no account email or notice content is written to browser console or server error output beyond ordinary roster UI
```

- [ ] **Step 2: Run focused local tests and verify failure before wiring**

Add the spec to the connected CI browser evidence command. Run it against a verified owned isolated project. Expected first run on incomplete wiring fails for missing capability/routes, then passes after wiring in earlier tasks.

- [ ] **Step 3: Verify packaging and release checks**

Run `python scripts/package-source.py` from `apps/journeys`, `npm test`, focused connected browser tests, SQL fixture and `npm run typecheck`. Inspect source archive or manifest to ensure every new source file is listed and ignored private dogfood records are absent. Expected: all pass.

- [ ] **Step 4: Commit the verification task**

Stage only browser test/helper, CI wiring and source manifest. Commit as `verify voluntary pilot interest boundaries`.

---

### Task 8: Document activation, notice updates and shutdown

**Files:**
- Create: `docs/operations/pilot-interest-runbook.md`
- Create a private internal dogfooding report template only in the ignored operator directory if not already created in Task 1

**Interfaces:**
- Consumes: Implemented feature contracts and approved notice/privacy inputs.
- Produces: Operational procedure for disabled default, preview QA and later production enablement. No live activation.

- [ ] **Step 1: Write the runbook**

Document:

- `pilotInterest` absent means dormant. Public page `404`, join/update refused, account-center discovery hidden and existing interested users can still withdraw.
- Configuration names `pilotInterest` and `KINNSO_PILOT_INTEREST_NOTICE_VERSION`; no secrets or approved final notice text in the runbook. The version must match a reviewed module notice with valid digest. Draft versions resolve only in non-production test environments.
- Preview QA uses a preview-only notice version and dedicated internal accounts. Operations production totals filter by production notice, so preview rows never count. Do not copy preview rows into production reporting.
- Privacy-owner launch checklist: approved bilingual text, version, digest, separate-from-pilot notice, minimal withdrawn tombstone disclosure and retention. Owner checks contact channel/sender/Operations handling before public enablement.
- Read-only roster use: contact only under approved channel, no export/marketing automation, respect withdrawal, never create pilot invitations from interest automatically.
- Disable response: remove capability from production config and redeploy. This closes new public opt-in and update. Withdrawal stays available through authenticated account status. Existing rows remain private. Resume only after correction and checks.
- Changing approved notice: reviewed new content/version/digest, then users with old notice show stale and must renew explicitly. Roster matches only the active approved notice.
- No step applies hosted migration or enables production without separate owner approval.

- [ ] **Step 2: Verify documentation only contains placeholders and public identifiers**

Run searches for private emails, notice fixtures, raw account IDs, credentials and unapproved final claims. Run `git diff --check`. Expected: no private values and no production enablement instructions executed.

- [ ] **Step 3: Final implementation review and commit**

Run unit/SQL/browser/typecheck/source-package verification. Review all tasks against the spec. Commit runbook and any remaining source-manifest update as `document voluntary pilot interest operations`. Leave production capability absent and report activation prerequisites as pending.

## Self-Review

- Spec coverage: Task 1 covers internal QA without real-traveller claims. Tasks 2–5 cover private state, notice/version guards, optimistic concurrency, withdrawal during outage, account-first page and explicit language. Task 6 covers the read-only roster and current-notice filtering. Task 7 covers sitemap/tracking/isolation. Task 8 covers gates, contact separation and shutdown.
- Step check: Each code task starts with concrete failing tests and has a focused pass command. Owner-supplied copy, staff identities, contact channel and production enablement remain explicit launch gates with no invented values.
- Type/interface check: RPC names and arguments match repository, API and status projections. The withdrawn tombstone is honored by delayed-join, deliberate rejoin, current-roster exclusion and account cascade tests.
- Review focus: All five risks have named tests in Tasks 2, 3, 4 and 7. Production-feature enablement is intentionally absent from every implementation task.
- Scope check: Internal dogfooding may produce separate bug-fix approvals. This plan does not change the parked real traveller pilot, payments, bookings, publishing, legacy sites, sitemap membership or v2 tracking.
