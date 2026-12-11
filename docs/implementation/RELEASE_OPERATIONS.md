# Release operations

Owner: `platform_operations`. This document describes the release controls implemented by the repository. It does not approve a deployment, database change, provider call or payment.

## Bind a release

Keep a private release record containing the frontend/backend commit, applied schema head, reviewed SQL hashes, enabled capabilities, corresponding-source archive hash, test runs, limitations and last-good application deployment. Bind test evidence to the actual source bytes. A previous green commit does not validate a newer candidate. Keep credentials, backups, customer data and audit exports out of the public repository and source archive.

Run the Journeys unit, build, typecheck, isolated integration and connected browser checks, plus the mature application's required regression checks. The connected runner verifies an owned local Supabase project before creating synthetic fixtures. Preserve unknown records; never reset an unrecognized target. Record skipped and unavailable checks separately from passing checks.

Review a scoped live schema delta before applying SQL. Historical migrations are not a deploy command. Rehearse the exact candidate against an authorized isolated restore, verify provider prerequisites and inspect data preservation. DDL followed by ROLLBACK proves that rehearsal only; it does not prove a production write succeeded. Inspect an uncertain outcome before considering a retry.

## Enable capabilities in stages

Verify independent-origin login and durable catalog, bookmarks, trip commands and import first. Verify creator publication, summary-versus-structured adoption and withdrawal next. Photo/storage and revocable sharing require their cleanup schema, server credential and scheduler checks. Then expose only the merchant, Ops, inbox, reconciliation and agent capabilities that passed their own role and state-transition acceptance.

`KINNSO_ENABLED_CAPABILITIES` controls product availability, while every protected request still requires current session and database authority. Preserve the existing onboarding, notification and financial audit contracts. Booking, payments, refunds and financial dispute decisions remain unavailable until their separately approved contracts and provider configuration exist.

The agent can return source-only previews with an explicit unconfigured-provider state. That state is not generated content or a saved trip. Paid generation/scan/maps require approved numeric budgets, pricing-unit conversion and actual-cost settlement before activation. Media storage accounting and notification provider/scheduler wiring also require explicit validation; a generic budget or job API does not establish those integrations.

Keep indexing disabled until the actual original-site URL inventory and canonical/redirect decisions are verified. A sitemap from another hostname cannot establish migration parity. Preserve the original application's availability throughout a controlled rollout.

## Application rollback

Record the exact last-good deployment before release. For an approved incident, disable the reviewed capability scope or promote that recorded application through the authorized provider process. Verify authenticated disabled requests return an explicit unavailable state, durable trip revisions and idempotency receipts survive, and restoring the capability reads the same stored state.

Preserve database data and immutable history. Do not drop newly populated tables, replay old financial functions, clear request receipts or reset production as an application rollback. Prefer a reviewed forward schema fix when reversal would lose new data. Local capability rollback evidence does not prove a cloud deployment rollback.

## Two-market walk pilot rehearsal

Run this on the isolated local target before enabling the walk route for participants. It exercises the same approvals, public pages, merchant links and funnel readers used by the pilot; telemetry is suppressed on local, so read funnel totals from rollback-only fixtures.

1. Create two authored three-stop walks in West Kowloon and two in Xinyi, each from a different creator. Approve the current revision through Operations and confirm both markets list them.
2. Link each approved walk to its destination article and open the article plus destination page in both authored locales. Confirm the article and destination open the intended walk, not a neighbour.
3. Save one walk in a browser session, mark its first stop, reopen it offline, and confirm progress agrees on the walk page and saved catalogue. Confirm the merchant picker offers every stop on the saved revision.
4. Rename one stop, publish and approve the new revision. Confirm the traveller's saved progress survives, the merchant link still resolves, and the old revision's article link stops serving.
5. Publish an expiring merchant note, then set the expiry in the past. Confirm current note coverage drops while the closed reporting window's funnel is unchanged.
6. Revoke one approved walk. Confirm its neighbour still opens and downloads, the closed window's saved and first-stop totals do not change, and the report shows separate current coverage.
7. Record equal 14-day UTC windows for both markets, the fixture counts used for the funnel, the blocked or skipped checks, and the exact source and schema revisions. Browser outcomes and database fixture counts are separate evidence; later participant data is reviewed against them.

From the repository root, run `node apps/journeys/scripts/walk-rehearsal.mjs`. The [runner](../../apps/journeys/scripts/walk-rehearsal.mjs) loads the local integration profile from `apps/web/.env.test`, verifies the Docker and API identities, and checks every migration version against the checkout. Start the named local stack with the candidate migrations applied, install workspace dependencies and Playwright Chromium, and leave ports 3495 and 3001 free. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when using an existing Chromium installation.

Each invocation builds Journeys with Webpack so the offline check uses production assets. The [browser scenario](../../apps/journeys/tests/e2e/two-market-walk.connected.spec.ts) uses seven temporary accounts across both apps. Four creators each author a guide, one merchant manages a branch in each market, one enrolled traveller opens an assigned walk and one Operations admin manages the run. The private `ownership.json` records the local database container and fixture IDs for recovery after an interruption. Its run directory under `.local-private/walk-rehearsals/<run-id>/` contains the stage outcomes, source and migration digests in `result.json`, plus the approval IDs and observed traveller outcomes in `browser.json` on success. Cleanup checks the owned rows by ID. A browser failure returns a nonzero exit and retains Playwright diagnostics there.

After cleanup, the [report fixture](../../apps/journeys/tests/integration/pilot-two-market-rehearsal.test.mjs) records authenticated report responses in `reporting.json`. The recent window ends yesterday in UTC. The preceding 14 days form the comparison window. Compare dated saves and visits across expiry and revocation, and read `publishedWalks` and `branchesWithCurrentNote` at each report’s `generatedAt`. Field results and hosted rollout require a separate Operations decision.

### District-day acceptance

In each district the browser publishes a reviewed connection, opens the same edition from both articles and the destination, saves six stops with both creator credits, marks the second meeting point visited and edits the private trip. It then clears Chromium’s HTTP cache, goes offline and reopens the public edition. The run also exercises print, withdrawal, retrying a completed save and resolving a connector report against a successor. The operator can suspend a day without withdrawing either of its source walks. A traveller who already saved the edition keeps their private trip.

The report counts distinct consented travellers who saved a day within the selected UTC window and the subset who marked that copy’s second meeting point visited during the same window. Conversion is undefined for an empty cohort. Operations records observed unaided arrivals separately in the private field record. Use the [district-day field instructions](WALK_BETA_FIELD_PACK.md#run-a-district-day) when scouting and agreeing the decision criteria.

On 1 December 2026 UTC, local run `06186702-346b-404c-872b-41400507db6d` passed the seven-account browser scenario and four database reporting tests on application commit `5b90bab05eabd52081f65529d6088ea4704a85ac`. Source digest `71126ed8a919681dd4a577a589ecf657f360b6a4a5ed5ede375e0c709eb188f1` used schema head `20261201182712`. Both districts reopened after an HTTP-cache clear with networking off. Each private JSON download contained six stops and the reviewed connector. Operations resolved the West Kowloon report against a replacement edition. Fixture cleanup passed. The rollback fixture verified distinct travellers, both markets, consent withdrawal and a null rate for an empty window. These are synthetic local checks. Hosted acceptance and observations in the field require their own evidence.

### Verified local rehearsal on 30 November 2026 UTC

Two consecutive runs on `kinnsoos-b1-20261002` passed the browser scenario, owned-row cleanup and all three rollback-only reporting tests. Run IDs in the private evidence directory identify each invocation.

| Run ID | Start–finish (UTC) | Browser outcome |
| --- | --- | --- |
| `a9e8520f-c06d-41c3-b366-418e40808898` | 19:09:01–19:13:44 | Four walks, eight discovery links, two merchant notes, offline reopen, revision, expiry and revocation passed |
| `4eab1eda-66a2-463a-8dcb-f0063f36390b` | 19:13:45–19:18:41 | All stages passed again with freshly provisioned accounts and guides |

Both runs used working-tree source SHA-256 `f51fb74dc19334128035db1fe8a53351104b7efc35c66438ec26db255cb0a778` on base commit `50346635c0c32f02acfb4fac6266b24d1f25c062` and migration head `20261129192652`, digest `f9222599ce78afbd96f049171f7a94c53ece9fe3fa6f0ec6dd6e9536369bd488`. The offline traveller retained one visited stop out of three after the creator renamed and moved that stop. Its branch note followed the stop until expiry, and a fresh traveller downloaded the surviving walk after its neighbour was revoked.

In the rollback fixture for 16–29 November UTC, each market had two creators, two approvals, two saved sessions and one session with a later first-stop visit. West Kowloon’s current branch-note count fell from one to zero on expiry and its current published-walk count fell from two to one on revocation. Xinyi retained two walks and one note. Both closed funnels stayed at one of two. The comparison window of 2–15 November had zero saves and zero conversions in each market.

### Verified field-pilot lifecycle on 30 November 2026 UTC

Two consecutive production-build rehearsals used fresh accounts on `kinnsoos-b1-20261002`. Both completed invitations and consent, four reviewed three-stop walks, two branch notes, offline progress, a re-reviewed revision, expiry, revocation, pause/resume, and two recorded market decisions. Each decision was confirmed in the browser, replayed idempotently, and reopened after completion. The stale run revision and stale report digest were both rejected. Each invocation verified cleanup and passed three reporting integration tests.

| Run ID | Start–finish UTC | West Kowloon | Xinyi |
| --- | --- | --- | --- |
| `739c7c6c-928d-4eff-b158-be2f6cedfbe1` | 20:07:36–20:08:54 | Revise | Continue |
| `dd5de215-377b-4b66-a652-0a7d0305ae5d` | 20:08:55–20:10:07 | Revise | Continue |

The decisions above were scripted for the synthetic exercise. The candidate working-tree SHA-256 was `ab1cdfe32d2e9c9100d26d6dc9dcee30aac8e88abef9e9759243bb3b3127e566` on base `50346635c0c32f02acfb4fac6266b24d1f25c062`. Migration head was `20261130200544` and the migration-set SHA-256 was `e27d64f478f4e90832170d013215ec3ac1e2196037e610778a27008c3251b2ad`.

Each browser report had four invited and four consented slots per market. The merchant and traveller participated in both markets. The separate 16–29 November UTC fixture produced one eligible save and one later visit in West Kowloon, zero in Xinyi, and zero in the preceding comparison window. It exercised exclusions for an unrelated walk and an event before binding. A moderator could read the run but could access neither a stored decision nor the report. An additional rollback check recorded three saved sessions and two same-version conversions across a replacement, and verified that revoking the new approval closed its measurement interval.

### Running a two-market field pilot

1. In Operations → Pilot, create a **Two-market walk pilot**. Pin the participation, privacy and content notices, the candidate release, the environment origin and the responsible owners. For a real run, supply the completed synthetic walk rehearsal in that environment for the same release commit. Local rehearsal evidence uses a working-tree digest and temporary accounts.
2. Assign two distinct creator slots to West Kowloon and two to Xinyi. Each market also needs a traveller and a merchant slot. A traveller or merchant can participate in both markets. Start recruiting, issue individual invitation codes, then activate participants after they accept the pinned notices. Assign the merchant’s authorised branch in each market.
3. Review the creator’s saved draft and its rights intake. After the creator publishes, approve the three-stop walk for its market and article. Bind that exact approval in the pilot control room. Review and bind replacements separately. Merchants open their assigned branch to link a stop and publish a timed visitor note. Travellers open assigned walks from their pilot workspace.
4. Choose a closed UTC reporting window. Read invited and consented counts separately from anonymous saved sessions. The comparison covers the same number of days immediately beforehand. A later visit counts once per session when it follows a save on the same bound approval. Current walks and notes reflect the time the report was generated.
5. Record **Continue**, **Revise** or **Stop** with a reason for each market. If the report changes during review, refresh the pilot and review the figures for the chosen dates again. Reopen the recorded figures or export the dated decision from the control room. For a real run, complete the physical-device, screen-reader, privacy/support and alert-owner observations before closing the run.

### Protected hosted rehearsal for the walking beta

Select the locally rehearsed application commit and obtain release-owner approval for the protected previews. The rehearsal uses the current checkout’s HEAD by default. Set `WALK_RELEASE_SHA` explicitly when running the tooling from a different commit, including during recovery. Use a clean archive of the application candidate for both preview projects. A new application commit needs its own rehearsal. The [field pack](WALK_BETA_FIELD_PACK.md) contains the four creator assignments and the Operations decision checklist.

1. Select the isolated `kinnso-os-pilot` project or its designated non-default development branch. From a terminal in the worktree root, run the interactive setup.

   ```powershell
   node apps/journeys/scripts/walk-pilot-setup.mjs
   ```

   Paste the project URL from **Connect**, its dashboard URL or its project reference. For a branch, enter the parent project reference when prompted. The terminal hides the project secret key and management token as you enter them. A new profile pins field-decision candidate `bd834f2bb837b85ed0d0608967b7a5502f00d344`. For an existing private profile, set `WALK_RELEASE_SHA` to this candidate when preparing its protected previews. Setup fills missing values in `.local-private/walk-hosted-pilot.env` and keeps the existing release and preview configuration. Press Enter at a credential prompt to finish that part later. Rerun the command to resume. Setup runs the read-only backend check when an Auth admin key is configured.

   For an externally managed profile, set `WALK_PILOT_PROFILE` and `WALK_RELEASE_SHA`. Supply `KINNSO_PILOT_PROJECT_REF`, `KINNSO_SUPABASE_URL`, and `KINNSO_SUPABASE_SERVICE_ROLE_KEY` or `KINNSO_SUPABASE_SECRET_KEY` in the profile. Branches also use `KINNSO_PILOT_PARENT_REF`. The management credential can come from `SUPABASE_ACCESS_TOKEN` or the provisioning tool's private credential file. Project settings and database read permissions cover the identity and ledger checks. A branch needs permission to read its parent's branch list. The full rehearsal uses database write permission on the isolated target for its fixtures. [Supabase token permissions](https://supabase.com/docs/guides/platform/personal-access-tokens)

   To repeat the backend check for the local profile, run the following command.

   ```powershell
   node --env-file=.local-private/walk-hosted-pilot.env apps/journeys/scripts/walk-hosted-rehearsal.mjs --check-backend
   ```

   `backendReady: true` confirms the project or branch identity, pinned migration ledger, Auth admin read and absence of an active pilot. Then set the two preview bindings using the same private configuration.

2. Use protected Journeys and editorial preview projects under the linked Vercel team. Build and deploy the same pinned Git source in both. Preserve the provider's full commit metadata. For each deployment append the argument array from the command below to the Vercel deploy invocation. It derives the runtime and build URL overrides and their nonsecret receipt from the verified project ref. Keep API keys in the protected project environments. Set the Journeys site origin and the editorial approved Journeys origin to the rehearsal Journeys URL. Enable connected creator, merchant, pilot, trips, Operations and notifications capabilities, merchant notes and HK/TW destination and article walks. Trips supports six-stop account saves. Notifications provides the private support inbox for stop and connector reports. Synthetic browser contexts start with only protection cookies and leave analytics consent unset.

   ```powershell
   node --env-file=.local-private/walk-hosted-pilot.env apps/journeys/scripts/walk-preview-bindings.mjs Journeys
   node --env-file=.local-private/walk-hosted-pilot.env apps/journeys/scripts/walk-preview-bindings.mjs editorial
   ```

3. Set `WALK_JOURNEYS_ORIGIN`, `WALK_EDITORIAL_ORIGIN` and `WALK_EDITORIAL_PROJECT_ID`. Use the exact immutable deployment origins. Obtain a fresh exact-host Netscape-format Vercel protection cookie jar for each preview and set `WALK_JOURNEYS_COOKIE_JAR` and `WALK_EDITORIAL_COOKIE_JAR` to the private paths. The Journeys project ID and team ID come from the linked Vercel project. `VERCEL_CLI_PATH` can point to the installed Vercel CLI JavaScript entry. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when using system Chrome.
4. Run the read-only check and then the guarded rehearsal. The run repeats the preflight, checks both deployments and opens seven owned accounts in the isolated backend. It reuses the local four-creator scenario, including actual merchant-note expiry, and records the result under the printed private run directory. The deterministic demo seed and legacy deploy command serve a different pilot.

   ```powershell
   node --env-file=.local-private/walk-hosted-pilot.env apps/journeys/scripts/walk-hosted-rehearsal.mjs --check
   if ($LASTEXITCODE -eq 0) { node --env-file=.local-private/walk-hosted-pilot.env apps/journeys/scripts/walk-hosted-rehearsal.mjs --run }
   ```

5. After an interruption, stop the original runner and browser worker. On the same tooling checkout and private profile, repeat `node --env-file=.local-private/walk-hosted-pilot.env apps/journeys/scripts/walk-hosted-rehearsal.mjs --recover <run-uuid>`. Recovery checks the recorded backend and commit. It disables owned accounts and sessions, unpublishes temporary content, revokes active invites and cancels an unfinished pilot. Completed synthetic runs, bound approvals and both decision snapshots remain available for audit. A fresh rehearsal uses a new UUID.
6. Before issuing real invitations, confirm the hosted result shows browser and retirement passed and the retained run is complete with two decisions on the expected release and origin. The real run needs working consent-based measurement, a reachable support owner and a completed field scout for every published walk. Record the dates of the agreed 14-day UTC window in the real run. Limit real traveller data to the approved isolated environment.

### Local verification of field decisions · 10 December 2026 UTC

Seven-account run `228be0db-d4d5-475a-b067-ab5b0cd94af6` passed on application commit `bd834f2bb837b85ed0d0608967b7a5502f00d344`, migration `20261210195059`. The rehearsal configured a four-of-six threshold. The West Kowloon summary recorded three observed unaided arrivals and one self-report across two editions. Operations recorded **Revise**. Xinyi recorded four observed unaided arrivals on one edition. An open access-critical case blocked **Continue** in the test, and Operations recorded **Continue** with zero open cases. Both districts had a withdrawal, a missed outing and zero measured saves. The browser checked both JSON exports against the stored records, replayed both confirmations and reopened the completed run. All four reporting checks and synthetic fixture cleanup passed. The [field pack](WALK_BETA_FIELD_PACK.md#review-field-counts-in-operations) describes the workbook conversion and decision procedure.

### Local verification of the beta tooling · 1 December 2026

The guarded local stack completed seven-account runs `f0ad5992-fe45-4129-a30a-762235b974fb` and `eaa5355d-7712-46f6-a330-6f7d98fbf90d`. Each opened four article-linked walks, reopened a saved walk offline, retained one of three visited stops after revision, recorded two synthetic market decisions, passed cleanup and passed all three reporting checks. The second run used `WALK_REHEARSAL_MERCHANT_EXPIRY=true` to exercise the hosted merchant form and wait for its note to expire. An earlier attempt timed out waiting for the fresh browser's Save button and completed cleanup. The scenario now releases the idle creator context and captures fresh-browser load errors.

Separate rollback-only checks exercised retirement twice after a partially created account set, after an unfinished run, and after a completed run with two decisions. The configured hosted profile failed the shared-production guard before a provider call. Hosted results, on-foot observations and real market decisions remain open.

## Restore and monitoring

An authorized logical database backup must be hash-bound and tested on an isolated target. Record the precise coverage: database metadata/data and migration history are separate from Storage object bytes, role passwords, Auth/OAuth/SMTP configuration and Vault decryption recovery. Never replace provider-managed Auth or Storage schemas with synthetic test schemas.

Configure the actual provider schedules and alert owner according to [metrics and alerts](METRICS_AND_ALERTS.md). A missing job outcome remains unknown. Failed attempts preserve previous success timestamps. Insufficient production p75 samples remain insufficient; local viewport and keyboard checks do not establish physical-device or screen-reader acceptance.

Record controlled post-release results on the deployed commit using explicitly approved accounts, content and cleanup. Keep the release partial until its outstanding provider, commercial-rule, accessibility and operational gates pass.
