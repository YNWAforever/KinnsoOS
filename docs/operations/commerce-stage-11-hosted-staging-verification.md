# Commerce Stage 11: hosted staging verification

**NOT RUN — production remains NO-GO.** This operator plan neither grants access nor authorizes a deployment, migration, charge, refund, transfer, notification, or real pilot enrollment. Having credentials is not approval. Main CI passed for the merged Stage 0–10 candidate (367 migrations), but that is not hosted acceptance; the earlier Stage 10 evidence describes a 371-file working tree and is not a clean release commit or hosted schema.

**Candidate-only runbook:** Stages 0–10 and their deployment and rehearsal prerequisites now live on main, but this document does not authorize a staging build or hosted write. Freeze the exact clean candidate commit, build IDs, migration list and regenerated provenance in §2 before any hosted checks.

## 1. Scope and approvals

Use two protected staging deployments (Web and Journeys) and one isolated staging Supabase project containing only approved test data. Record the exact team/project IDs, origins, commit, deployment IDs, DB project ref/connection identity, Stripe sandbox/account, test-mode webhook endpoint, and last-good Web build. Both apps must point to the same designated staging Auth/DB if the approved architecture calls for it. A preview alias alone does not prove isolation. Stop on a shared or ambiguous target.

Copy the [approval template](commerce-stage-11-approval.template.json) and [evidence template](commerce-stage-11-evidence.template.json) into the private run directory. Keep credentials in a secret manager; no connection strings, bearer tokens, signing headers, cookie jars, private customer data or raw Stripe responses in evidence. Keep evidence access restricted, even for test emails, booking identifiers and statements.

| Gate | Named decision and boundary |
| --- | --- |
| Read-only baseline | Platform + DB owner: exact team, two origins, project ref, read access, recording location. No write permissions implied. |
| Backup and migration | DB owner + independent verifier: approved backup, restore target, exact ordered files, source and transformed payload hashes, catalog query hash, envelope hash, one execution window, last-good application. |
| Protected staging deployment and fixtures | Platform + Product/Ops: exact build and staging sources, fixture accounts/slots, test seat and spend limits, start/stop time, backup operator; no customer accounts or communications. |
| Stripe test-mode exercise | Payments + Finance: exact sandbox, endpoint and allowed `livemode=false` operations. Separate approval for temporarily enabling **staging Web** checkout, test refund and original-event resend. No real payout rail transfer. |
| Alert delivery exercise | Ops + Platform: separately approved non-customer sink, window and one labelled message. Until then use `preview` with the sink unset or isolated. |
| Release decision | Platform, DB, Payments, Finance, Product and Ops sign the staging evidence. Production promotion, cohort and money movement require a separate approval. |

Migration question (keep the original question and direct reply in the ticket):

> Do you approve applying only the ordered delta in `<manifest SHA-256>` for commit `<SHA>` to staging project `<project ref>`, using payload `<SHA-256>`, transaction `<SHA-256>` and catalog query `<SHA-256>`, from catalog `<baseline>` to `<committed>` in window `<UTC range>` after verified backup `<ID>` and separate restore and rehearsal `<references>`? No deploy, flag change, payment, transfer, notification, or production activity is included.

Link that question to a unique `questionId`; a generic “go ahead” or changing any bound input does not authorize the write. Preserve a second approval for rollout/activation. No waived or unexecuted scenario is a PASS.

## 2. Freeze the candidate and capture staging identity

Commands are for PowerShell 7, from a clean, reviewed checkout with the repository-pinned Node/pnpm versions, PostgreSQL client tools matching the hosted server major, authenticated Vercel CLI, and Stripe CLI 1.53.0 or compatible. Use the normal CI for both builds and connected tests; never point local setup, reset, seed, fault, or teardown tests at hosted staging. Keep `BOOKING_LIVE=false` for all local checks. Obtain the generated types and provenance from an approved migration-built **local** stack or exact-candidate CI, not `pnpm db:types` pointed at a hosted database.

Set the non-secret environment inputs: `STAGE11_RUN_ID` (e.g. `20261226-A`), `STAGE11_CANDIDATE_SHA`, `STAGE11_VERCEL_TEAM`, `STAGE11_WEB_ORIGIN`, `STAGE11_JOURNEYS_ORIGIN`, `STAGE11_WEB_DEPLOYMENT_ID`, `STAGE11_JOURNEYS_DEPLOYMENT_ID`, `STAGE11_SUPABASE_REF`, `STAGE11_READ_SERVICE`, `STAGE11_WRITE_SERVICE`, and `STAGE11_RESTORE_SERVICE`. Define three distinct libpq services in an operator-private `PGSERVICEFILE`. Use the approved direct/session connection, `sslmode=verify-full` with its trusted certificate, and credentials via a private `PGPASSFILE` or managed injection. Do not put secret values or database URLs on process command lines. The read service must be able to read the selected catalog; all read queries run in an explicit read-only transaction. The approved recovery target must not route to staging or production; check each service's actual host/project and DB in the provider dashboard and `\conninfo` before proceeding.

```powershell
$ErrorActionPreference = 'Stop'
function Check-Native { if ($LASTEXITCODE -ne 0) { throw "Native command failed: $LASTEXITCODE" } }
$Head = (git rev-parse HEAD).Trim(); Check-Native
if ($Head -ne $env:STAGE11_CANDIDATE_SHA -or (git status --porcelain --untracked-files=normal)) { throw 'Wrong or dirty candidate' }
if ($env:STAGE11_RUN_ID -notmatch '^[A-Za-z0-9-]{3,80}$') { throw 'Invalid run ID' }
$Run = ".local-private/stage11-$($env:STAGE11_RUN_ID)"
New-Item -ItemType Directory -Path $Run | Out-Null
foreach ($service in @($env:STAGE11_READ_SERVICE, $env:STAGE11_WRITE_SERVICE, $env:STAGE11_RESTORE_SERVICE)) {
    if ($service -notmatch '^[A-Za-z0-9_-]+$') { throw 'Expected named libpq services' }
}
if (@(@($env:STAGE11_READ_SERVICE, $env:STAGE11_WRITE_SERVICE, $env:STAGE11_RESTORE_SERVICE) | Sort-Object -Unique).Count -ne 3) { throw 'Use distinct reviewed services' }
Copy-Item docs/operations/commerce-stage-11-approval.template.json "$Run/approval-record.json"
Copy-Item docs/operations/commerce-stage-11-evidence.template.json "$Run/evidence.json"
$env:BOOKING_LIVE = 'false'
node scripts/ensure-db-types.mjs; Check-Native
node --test tooling-tests/commerce-staging.test.mjs tooling-tests/migration-release.test.mjs tooling-tests/database-types.test.mjs tooling-tests/scheduled-job-ownership.test.mjs; Check-Native
Copy-Item .local-private/db-types-provenance.json "$Run/db-types-provenance.json"
git archive --format=zip --output="$Run/candidate.zip" $Head; Check-Native
Get-FileHash "$Run/candidate.zip"
foreach ($deployment in @($env:STAGE11_WEB_DEPLOYMENT_ID, $env:STAGE11_JOURNEYS_DEPLOYMENT_ID)) {
    if ($deployment -notmatch '^dpl_[A-Za-z0-9]+$') { throw 'Expected immutable deployment IDs' }
    $metadata = vercel inspect $deployment --scope $env:STAGE11_VERCEL_TEAM --non-interactive --format=json | ConvertFrom-Json
    Check-Native
    $metadata | Select-Object id, name, url, readyState, target, projectId
}
```

For each origin also run `vercel inspect $env:STAGE11_WEB_ORIGIN --scope $env:STAGE11_VERCEL_TEAM --non-interactive --format=json` (repeat for Journeys). Verify READY, the exact teams/projects and immutable deployment IDs, candidate Git SHA, and serving alias; record only the allowlisted metadata. If an app build does not exist yet, pause the paired probe until it is deployed through the separately authorized **staging** pipeline. Do not use production `vercel promote` or `vercel rollback` against a preview. For a bracketed rollback drill, provision the previous compatible version in the same approved staging project with its own safe flags and switch only the dedicated staging callback/alias via the approved pipeline.

Read the ordered staging ledger. The [catalog fingerprint](commerce-stage-11-catalog-digest.sql) covers the ledger and scoped object definitions, owners, ACLs (including column ACLs), RLS, triggers, roles and memberships. Compare raw definitions and effective grants for any drift; the digest by itself is not a privilege attestation. DB owner must extend/review the query if the selected delta touches objects outside its scope; rehash and reapprove it.

```powershell
$CatalogPath = 'docs/operations/commerce-stage-11-catalog-digest.sql'
$Catalog = Get-Content -LiteralPath $CatalogPath -Raw
function Read-StagingDb([string]$Query) {
    $result = psql -X -qAt -v ON_ERROR_STOP=1 -d "service=$env:STAGE11_READ_SERVICE" `
        -c "BEGIN READ ONLY; SET LOCAL ROLE postgres; SET LOCAL search_path=pg_catalog; $Query; ROLLBACK;"
    Check-Native
    $result
}
Read-StagingDb 'SELECT version FROM supabase_migrations.schema_migrations ORDER BY version' |
    Set-Content -LiteralPath "$Run/baseline-ledger.txt" -Encoding utf8NoBOM
$Baseline = (Read-StagingDb $Catalog).Trim()
Get-FileHash -LiteralPath $CatalogPath -Algorithm SHA256
```

Use the same catalog role and search path in the restore rehearsal. Confirm `Read-StagingDb 'SELECT (NOT kinnso_internal.payments_enabled() AND NOT kinnso_internal.fake_checkout_enabled() AND NOT kinnso_internal.email_outbox_enabled())::text'` returns `true`; the catalog fingerprint also binds the DB flag rows. Compare the ledger against the **exact** source prefix, reconcile prior migrations and their actual definitions, and manually approve the ordered missing files and dependency closure. On the merged candidate the packet builder accepts only the 14-file commerce suffix `20261225100000`–`20261225220000` after baseline `20261220121000`. If older prerequisites are missing, a version is unexplained, or any other file is pending, stop for a separate review. Never “repair” migration history to clear the gate. If no migration is pending, skip §3 writes and still check hosted catalog, grants and build identity.

Review existing provider references and seat accounting before the delta. Use the Stage 7 migration's preconditions and [Stage 8 queries](commerce-stage-8-pilot-and-refund-seats.md#pilot-eligibility) on objects already present; on an earlier schema, run checks that reference new relations **on the migrated restore**. Stop for any receipt reuse, malformed/mismatched references, negative or inconsistent capacity, or live-mode evidence. Do not adjust financial rows merely to make a check pass.

## 3. Backup, assemble, rehearse and apply once

Form `$Run/plan.json` with `head`, `project` (exact `STAGE11_SUPABASE_REF`), `scope` (private ticket/window/ledger reference), `questionId`, and `reviewedFiles` (array of the exact ordered `.sql` filenames), saved as UTF-8 without BOM. To print the **proposed**, not approved, source suffix and SHA-256 values:

```powershell
$Applied = @(Get-Content -LiteralPath "$Run/baseline-ledger.txt")
$Migrations = @(Get-ChildItem -LiteralPath supabase/migrations -Filter '*.sql' -File | Sort-Object Name)
$SourceVersions = @($Migrations | ForEach-Object { $_.Name.Substring(0,14) })
if ($Applied.Count -eq 0 -or $Applied.Count -gt $SourceVersions.Count -or
    (Compare-Object $Applied @($SourceVersions | Select-Object -First $Applied.Count) -SyncWindow 0)) { throw 'Unexpected staging ledger' }
$Migrations | Select-Object -Skip $Applied.Count | Get-FileHash -Algorithm SHA256
```

Once reviewed and `plan.json` is saved, run:

```powershell
node scripts/prepare-commerce-staging.mjs prepare $Run; Check-Native
```

This offline command reads Git-object bytes, checks the source ledger prefix and reviewed delta, and emits `manifest.json`, `payload.sql`, and the expected `result-ledger.txt`. The manifest contains the full ordered source inventory and provenance plus separate hashes for transformed delta fragments. The payload removes only paired outer transaction markers and puts the true migration journal writes inside the new atomic envelope. Review both raw migration hashes and transformed fragments. No network connection is opened by the builder. Never apply `payload.sql` by itself or use `supabase db push` for this approved transaction.

Obtain approved consistent backup and restore under a fresh one-hour window. For a **provider-approved logical backup** on a matching disposable recovery target, these commands are the equivalent operator steps; record backup ID/time, hash, restore timing and verified checks. Use managed export/restore if managed ownership, platform schemas or roles cannot be restored by the chosen credentials; do not invoke `--clean`, discard ownership/grants, or restore onto the live staging DB. Encrypt the dump in the approved backup vault, not in the evidence directory.

```powershell
# STAGE11_BACKUP_FILE is a path on approved encrypted storage, not a secret.
pg_dump --format=custom --file=$env:STAGE11_BACKUP_FILE --dbname="service=$env:STAGE11_WRITE_SERVICE"; Check-Native
Get-FileHash -LiteralPath $env:STAGE11_BACKUP_FILE -Algorithm SHA256
pg_restore --list $env:STAGE11_BACKUP_FILE | Out-Null; Check-Native
# Recovery service is separately verified, empty, compatible, and disposable.
pg_restore --single-transaction --exit-on-error --dbname="service=$env:STAGE11_RESTORE_SERVICE" $env:STAGE11_BACKUP_FILE; Check-Native
```

For the named restore only, prove the restored baseline digest equals staging, then derive the intended committed catalog in a rollback-only transaction. Review durable in-transaction DDL, data changes and journal values before the readback; no callbacks, jobs or provider integrations may be active on this recovery target.

```powershell
$RestoreDb = "service=$env:STAGE11_RESTORE_SERVICE"
function Read-RestoreCatalog {
    $digest = psql -X -qAt -v ON_ERROR_STOP=1 -d $RestoreDb `
        -c "BEGIN READ ONLY; SET LOCAL ROLE postgres; SET LOCAL search_path=pg_catalog; $Catalog; ROLLBACK;"
    Check-Native
    $digest.Trim()
}
$RestoredBaseline = Read-RestoreCatalog
if ($RestoredBaseline -ne $Baseline) { throw 'Restored catalog differs: investigate coverage and owners' }
$Payload = Get-Content -LiteralPath "$Run/payload.sql" -Raw
$Committed = (("BEGIN; SET LOCAL ROLE postgres; SET LOCAL search_path=pg_catalog; SET LOCAL standard_conforming_strings=on; SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='120s';`n$Payload`n$Catalog; ROLLBACK;") |
    psql -X -qAt -v ON_ERROR_STOP=1 -d $RestoreDb).Trim()
Check-Native
@{ baseline=$Baseline; committed=$Committed } | ConvertTo-Json |
    Set-Content -LiteralPath "$Run/catalog-plan.json" -Encoding utf8NoBOM
node scripts/prepare-commerce-staging.mjs assemble $Run; Check-Native
```

`packet.json` now binds the catalog, committed envelope SHA-256, payload SHA-256, candidate, project and acknowledgement. On the restore, run the failure envelope first and verify the reason is `MIGRATION_POSTCHECK_FAILED` and the ledger/catalog stayed at baseline; then run the real envelope once, check `COMMIT` plus exact acknowledgement, and recapture the ledger/catalog. Run again **only on that restore** as the no-replay control: expect `MIGRATION_BASELINE_CHANGED`. A rehearsal with any other error does not pass. Record backup freshness and comparison results under `recovery.json` (input in the [approval template](commerce-stage-11-approval.template.json)). Repeat §2 fingerprint on staging within five minutes of the approved apply.

```powershell
function Test-RestoreRefusal([string]$Envelope, [string]$ExpectedError, [string]$ExpectedCatalog) {
    $PSNativeCommandUseErrorActionPreference = $false
    $output = psql -X -v ON_ERROR_STOP=1 -d $RestoreDb -f $Envelope 2>&1
    if ($LASTEXITCODE -eq 0 -or ($output -join "`n") -notmatch $ExpectedError) { throw 'Unexpected restore drill result' }
    if ((Read-RestoreCatalog) -ne $ExpectedCatalog) { throw 'Restore catalog changed after refusal' }
}
$Packet = Get-Content -LiteralPath "$Run/packet.json" -Raw | ConvertFrom-Json
Test-RestoreRefusal "$Run/failure-transaction.sql" 'MIGRATION_POSTCHECK_FAILED' $Baseline
$restoreApply = psql -X -v ON_ERROR_STOP=1 -d $RestoreDb -f "$Run/transaction.sql"; Check-Native
if ('COMMIT' -notin $restoreApply -or $restoreApply[-1] -ne $Packet.acknowledgment -or
    (Read-RestoreCatalog) -ne $Committed) { throw 'Restore commit acknowledgement or catalog mismatch' }
psql -X -v ON_ERROR_STOP=1 -d $RestoreDb -f docs/operations/commerce-stage-11-readback.sql; Check-Native
Test-RestoreRefusal "$Run/transaction.sql" 'MIGRATION_BASELINE_CHANGED' $Committed
```

**Staging write gate.** DB owner fills `migration-approval.json` and `recovery.json` with observed evidence and the direct named approval; see template sections `migrationApprovalInput` and `migrationRecoveryInput`. Record the ticket link, exact time window, and review prerequisites in the outer approval record. Confirm staging has not changed, notification and checkout controls remain off, the services were not rebound, and no other release executor is active. If claim generation fails, **do not** run `psql`. Retain the claim even on failure. Do not modify the packet directory in another process.

Use the exact `head`, `project`, `scope`, `questionId`, `sha256` (payload SHA-256), `envelopeSha256` and `catalogQuerySha256` from `packet.json` where the input template requires them. Set `authorized=true` only after the recorded reply to that `questionId`; include `acceptedAt` and UTC `notAfter`. Recovery results must be the observed `PASS_CONSISTENT_DATABASE_EXPORT`, `PASS_DATABASE_LOGICAL_RESTORE` (nonempty `checks` with `result: "PASS"`), and `PASS_FAILURE_COMMIT_POSTCHECK_NO_REPLAY`. Use the same backup ID throughout. Export the two filled subobjects from the private outer record without retyping the hashes:

```powershell
$Approval = Get-Content -LiteralPath "$Run/approval-record.json" -Raw | ConvertFrom-Json
$Approval.migrationApprovalInput | ConvertTo-Json -Depth 12 |
    Set-Content -LiteralPath "$Run/migration-approval.json" -Encoding utf8NoBOM
$Approval.migrationRecoveryInput | ConvertTo-Json -Depth 12 |
    Set-Content -LiteralPath "$Run/recovery.json" -Encoding utf8NoBOM
```

```powershell
$Packet = Get-Content -LiteralPath "$Run/packet.json" -Raw | ConvertFrom-Json
if ($Packet.project -ne $env:STAGE11_SUPABASE_REF) { throw 'Wrong staging project' }
$ObservedCatalog = (Read-StagingDb $Catalog).Trim()
@{
    project=$Packet.project; catalog=$ObservedCatalog; observedAt=[DateTimeOffset]::UtcNow.ToString('o')
    readOnly=$true; envelopeSha256=$Packet.envelopeSha256; catalogQuerySha256=$Packet.catalogQuerySha256
} | ConvertTo-Json | Set-Content -LiteralPath "$Run/observed-baseline.json" -Encoding utf8NoBOM
node scripts/prepare-commerce-staging.mjs claim $Run; Check-Native
if ((Get-FileHash -LiteralPath "$Run/transaction.sql" -Algorithm SHA256).Hash.ToLowerInvariant() -ne $Packet.envelopeSha256) {
    throw 'Guarded envelope bytes changed; preserve the claim and stop'
}
psql -X -v ON_ERROR_STOP=1 -d "service=$env:STAGE11_WRITE_SERVICE" -f "$Run/transaction.sql"
$ApplyExit = $LASTEXITCODE
"exit=$ApplyExit; expected acknowledgement=$($Packet.acknowledgment)"
```

Require exit `0`, `COMMIT` and the exact final acknowledgement to classify client confirmation. Then independently read back **even after apparent success**:

```powershell
$ObservedLedger = @(Read-StagingDb 'SELECT version FROM supabase_migrations.schema_migrations ORDER BY version')
$ExpectedLedger = @(Get-Content -LiteralPath "$Run/result-ledger.txt")
if (Compare-Object $ExpectedLedger $ObservedLedger -SyncWindow 0) { throw 'Ledger mismatch: stop, no replay' }
if ((Read-StagingDb $Catalog).Trim() -ne $Packet.committed) { throw 'Catalog mismatch: stop, no replay' }
psql -X -v ON_ERROR_STOP=1 -d "service=$env:STAGE11_READ_SERVICE" -f docs/operations/commerce-stage-11-readback.sql
Check-Native
```

If client exit, `COMMIT`, or acknowledgement is missing, outcome is **unknown**, not “not applied.” Reconcile with fresh read-only ledger/catalog: committed → record readback and inspect affected invariants; unchanged baseline → failed apply, require fresh authority before any new attempt; divergence → incident, freeze the target. Never replay automatically or erase the claim. The [readback SQL](commerce-stage-11-readback.sql) checks effective DB flags, service-only RPCs, authenticated-only RPC grants, internal table isolation and aggregate counts. Before fixtures expect an empty roster and no live-mode event. Confirm actual functions' body-level role checks with real accounts; SQL grants do not establish runtime authorization.

## 4. Safe configuration and probes

Review effective runtime settings for **each actual deployment** with Platform before HTTP probes. Dashboard or deployment API evidence must confirm binding by Git/build ID; an env listing or pull is **not** evidence of values on an existing deployment. Record only flags, checked origin relationships and secret presence/class, not values.

| Surface | Required baseline |
| --- | --- |
| Web | `BOOKING_LIVE=false`, `NEXT_PUBLIC_SITE_URL` exact staging origin, public Supabase URL/key and `SUPABASE_SERVICE_ROLE_KEY` tied to staging; secret only on server. Test-mode `STRIPE_SECRET_KEY` and exact staging endpoint `STRIPE_WEBHOOK_SECRET`; `AGENT_LIVE` stays as approved. |
| Journeys | `KINNSO_SITE_URL` exact staging origin. `KINNSO_SUPABASE_URL`, `KINNSO_APPROVED_SUPABASE_ORIGIN`, `KINNSO_LEGACY_AUTH_ORIGIN` agree, project-bound publishable and server keys. No `booking` / `payment` capability and no `KINNSO_PAYMENTS_PROVIDER` configured for this Web drill. `KINNSO_EMAIL_PROVIDER=none` or unset; DB `payments`, `payments_fake_checkout`, `email_outbox` remain false. |
| Delivery | For non-delivering health probes use `KINNSO_COMMERCE_ALERTS_MODE=preview`. `off` alone is not a delivery kill switch for unrelated health alerts or `?test=1`. Keep other schedulers, subscriber lists and provider email receipts inert or separately scoped. Signing keys and endpoint routing, not the Web flag, separate Stripe modes. |

Use exact approved HTTPS origins with no credentials, paths or redirects. A production-looking or unrecognized alias is a stop even if it returns `200`. Use the approved preview access mechanism scoped **only** to its matching origin; confirm how Stripe reaches the endpoint without opening the rest of staging. A redirect, protection challenge, or runtime `skipped` is not a successful probe.

```powershell
$Web = $env:STAGE11_WEB_ORIGIN
$Journeys = $env:STAGE11_JOURNEYS_ORIGIN
foreach ($origin in @($Web, $Journeys)) {
    if ($origin -cnotmatch '^https://[a-z0-9.-]+$') { throw 'Expected the exact bare HTTPS staging origin' }
}
$WebHeaders = @{}       # If required, inject the Web-only protection header from the vault.
$JourneyHeaders = @{}   # If required, inject the Journeys-only protection header from the vault.
function Expect-Http($Response, [int]$Expected) {
    if ([int]$Response.StatusCode -ne $Expected) { throw "HTTP $($Response.StatusCode), expected $Expected" }
}
$health = Invoke-WebRequest "$Web/api/health" -Headers $WebHeaders -MaximumRedirection 0 -SkipHttpErrorCheck
Expect-Http $health 200
if (($health.Content | ConvertFrom-Json).ok -ne $true) { throw 'Web database health not OK' }
Expect-Http (Invoke-WebRequest "$Web/api/cron/booking-reservation-expire" -Headers $WebHeaders -MaximumRedirection 0 -SkipHttpErrorCheck) 401
Expect-Http (Invoke-WebRequest "$Web/api/admin/booking-payout-reconciliation" -Headers $WebHeaders -MaximumRedirection 0 -SkipHttpErrorCheck) 401
Expect-Http (Invoke-WebRequest "$Web/api/stripe/webhook" -Method Post -Headers $WebHeaders -ContentType 'application/json' -Body '{}' -MaximumRedirection 0 -SkipHttpErrorCheck) 401
$badSignature = $WebHeaders + @{ 'Stripe-Signature' = ('t=' + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() + ',v1=' + ('0' * 64)) }
Expect-Http (Invoke-WebRequest "$Web/api/stripe/webhook" -Method Post -Headers $badSignature -ContentType 'application/json' -Body '{}' -MaximumRedirection 0 -SkipHttpErrorCheck) 400
Expect-Http (Invoke-WebRequest "$Journeys/api/cron/health-alert?dryRun=1" -Headers $JourneyHeaders -MaximumRedirection 0 -SkipHttpErrorCheck) 401
$CronHeaders = $JourneyHeaders + @{ Authorization = "Bearer $env:STAGE11_JOURNEYS_CRON_SECRET" }
$preview = Invoke-RestMethod "$Journeys/api/cron/health-alert?dryRun=1" -Headers $CronHeaders -MaximumRedirection 0
if ($preview.ok -ne $true -or $preview.data.dryRun -ne $true -or $preview.data.delivered -ne $false -or $null -eq $preview.data.commerce) { throw 'Commerce preview not verified' }
$preview.data | Select-Object dryRun, delivered, states, commerce
$test = Invoke-RestMethod "$Journeys/api/cron/health-alert?dryRun=1&test=1" -Headers $CronHeaders -MaximumRedirection 0
if ($test.data.test -ne $true -or $test.data.delivered -ne $false) { throw 'Self-test dry-run not verified' }
```

Repeat the DB aggregate readback and compare **deltas**, not just HTTP codes. Expect no booking, inbox, outbox or notification change from negative probes. For the origin denial control, use only a separately verified alternate host for **the same owned Journeys staging deployment**, with `dryRun=1`, expect `403`; never send a cron bearer to an unrelated host. Leave the Web expiry sweeper unscheduled unless independently approved.

## 5. Hosted scenario order

Use scenario IDs in the evidence template. Capture the result before and after every write, not just screenshots. Authenticated Web actions use the browser; do not invent stable Server Action IDs, share cookies, or call internal service RPCs to manufacture a pass.

| Cases | Operation and acceptance |
| --- | --- |
| C01–C04 | Verify identity, signed-in and guest Web **Booking OFF**, the catalog and direct write denials; verify the malformed/unsigned callback controls leave zero new rows. Use matching authenticated success controls later. |
| C05–C06 | In `/en/admin/bookings/pilot` ops admin grants one slot to an approved, dedicated test actor: seats `1`, hours `1` for an expiry test, ticket/reason. Update the same key, confirm one row with a new audit entry. Analyst can view but change is denied; verify no write for traveler, wrong slot, or expired session. A fresh account with no approval sees the interest form; don't submit customer contact details. |
| C07 | Only after recorded approval, deploy `BOOKING_LIVE=true` **on protected staging Web only**, bound to test mode; leave Journeys disabled. Independently count the approved fixtures and enforce the agreed cohort, total spend and request caps; the app's per-traveler/slot limit is not a global rollout cap. Use two approved accounts and one remaining seat. Confirm one reservation, one Checkout session, one payment/settlement and `booked_count +1`; loser cannot reach pay. Use only a Stripe-published test instrument via hosted Checkout. |
| C08–C10 | Resend the original provider event and compare `delivery_count`, booking count, and ledger. For delayed methods use a supported instrument and observe unpaid completion then async success; to test late success, delay the original delivery past the recorded 35-minute hold (without editing the payment). Capacity returns at expiry without cron; late payment opens one `reservation_expired` exception, no settlement. Use an approved disposable fault harness for amount/currency conflict, delivery out of order, or lost HTTP acknowledgement not controllable via sandbox. Keep cases BLOCKED if unavailable; don't forge Stripe events or replay stale signature headers. |
| C11 | Revoke before a fresh reserve and separately before a hold can attach (requires controlled staging barrier); verify denial, expiry and audit. An already-attached, still-open session must reconcile its signed callback even after revocation or `BOOKING_LIVE=false`. No attempt to invalidate or reassign its references. |
| C12–C13, C20 | Compare preview aggregate, named on-call owners and thresholds against the Web queue. Use the disposable fault harness to verify an unavailable snapshot is not reported as zero. Verify actual hosted scheduler inventory and two observed run timestamps via Vercel logs, and missed-run detection via the operator's heartbeat monitor; one suggested threshold is two absent 15-minute intervals, subject to owner approval. Preview HTTP is not scheduler proof. Only separately authorized, isolated sink: one labelled test, verify sink receipt/no customer data, return to preview and check no further delivery. |
| C14–C17 | In `/en/admin/bookings/reconciliation?booking=<test-uuid>` refund one confirmed and one completed test booking. Only confirmed/unfulfilled releases exact seats once; both dispute settlement, completed retains seats. For a verified original refund after lost acknowledgement use `/en/admin/bookings/alerts` → **Record verified refund**; read verified succeeded ID, PaymentIntent, amount, currency, one event, closed attempt, no second provider write. Pending/failed/unknown changes no seat; a mismatched refund must be refused. **Close alert** only after independently proving no refund succeeded or is pending, and wait its allowed age. If the sandbox cannot yield a required state, leave it BLOCKED; don't create manual refund-attempt rows, intercept live traffic or resend money to simulate success. |
| C18–C19, C21 | Finance reconciles merchant/creator/platform legs in exact minor units and statement totals, using sandbox or verified offline evidence, not real transfers. Record failure/paid/recovered receipts; same-reference replay is a no-op and conflicting facts fail, unallocated creator batches remain separate. Analyst export at `/api/admin/booking-payout-reconciliation?booking=<test-uuid>` is private/no-store; unauthorized access denied and no guest email leaked. Primary and backup independently sign the handoff; verify queue reload, privacy/support access and the escalation ticket. In Journeys compare signed-in fixture-owner support inbox (`GET /api/support`) with the Ops board (`GET /api/support?ops=true`, `GET /api/ops/privacy`); confirm another traveler gets no fixture data. Use the app's current session/intent path, not a shared bearer. Use a non-delivering support test channel or leave submission untested. |
| C22 | Before any rollback set `BOOKING_LIVE=false` and read it back on both candidate and last-good Web. Keep callbacks working without resetting the database. Verify the older two-argument handler with one approved in-flight test session: accepted payment can open a `payment_details_missing` hold but must not silently consume capacity or settle; restore candidate, use **Verify Stripe payment** or original replay, reconcile amount, capacity and hold age. Older handlers don't write inbox event IDs. Confirm no new checkout, exact alias IDs, no grants restored, safe settings and Ops ownership of any remaining queue item. |

Once test-mode access is separately approved, inject `STRIPE_API_KEY` from the sandbox secret store. Verify key prefix **before any Stripe call**, and confirm exact account, sandbox and endpoint in the Stripe Dashboard. `stripe` may contact provider APIs even for read-only commands; do not run these until the Payments gate.

```powershell
if ($env:STRIPE_API_KEY -notmatch '^(sk|rk)_test_[A-Za-z0-9]+$') { throw 'Only a designated Stripe test key is allowed' }
if ($env:STAGE11_STRIPE_ACCOUNT -notmatch '^acct_[A-Za-z0-9]+$' -or
    $env:STAGE11_STRIPE_ENDPOINT -notmatch '^we_[A-Za-z0-9]+$') { throw 'Expected the approved account and endpoint IDs' }
$account = (stripe accounts retrieve | ConvertFrom-Json); Check-Native
if ($account.id -ne $env:STAGE11_STRIPE_ACCOUNT) { throw 'Stripe account mismatch' }
$endpoint = (stripe webhook_endpoints retrieve $env:STAGE11_STRIPE_ENDPOINT | ConvertFrom-Json); Check-Native
if ($endpoint.id -ne $env:STAGE11_STRIPE_ENDPOINT -or $endpoint.livemode -ne $false -or
    $endpoint.status -ne 'enabled' -or $endpoint.url -ne "$Web/api/stripe/webhook") { throw 'Wrong Stripe endpoint' }
foreach ($kind in @('checkout.session.completed', 'checkout.session.async_payment_succeeded')) {
    if ($kind -notin $endpoint.enabled_events -and '*' -notin $endpoint.enabled_events) { throw "Endpoint lacks $kind" }
}
$endpoint | Select-Object id, livemode, status, url, enabled_events
# After an authorized hosted Checkout, with the private, original event and refund IDs:
if ($env:STAGE11_EVENT_ID -notmatch '^evt_[A-Za-z0-9]+$') { throw 'Expected the original event ID' }
$event = stripe events retrieve $env:STAGE11_EVENT_ID | ConvertFrom-Json; Check-Native
if ($event.livemode -ne $false -or $event.id -ne $env:STAGE11_EVENT_ID -or
    $event.type -notin @('checkout.session.completed', 'checkout.session.async_payment_succeeded')) { throw 'Wrong original Checkout event' }
# Only after checking the event's Session/Intent against the approved booking and authorizing a resend:
stripe events resend $event.id --webhook-endpoint $endpoint.id --confirm | Out-Null; Check-Native
# Check resulting endpoint HTTP status in Stripe delivery logs; CLI success alone is not delivery.
if ($env:STAGE11_REFUND_ID -notmatch '^re_[A-Za-z0-9]+$') { throw 'Expected the original refund ID' }
$refund = stripe refunds retrieve $env:STAGE11_REFUND_ID | ConvertFrom-Json; Check-Native
$refund | Select-Object id, status, amount, currency, payment_intent
# Match actual receipt against the exact booking terms; do not create a refund from this command block.
```

For checkout/replay/refund readback, provide the test booking ID recorded from the staging UI, not an arbitrary traveler ID. Keep the result private and redact provider references in shared evidence.

```powershell
$booking = $env:STAGE11_BOOKING_ID
if ($booking -notmatch '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') { throw 'Expected the recorded test booking UUID' }
$query = @"
SELECT b.status, b.qty, b.total_amount, b.currency, a.booked_count,
       r.status AS reservation_status, r.expires_at, s.status AS settlement_status,
       e.reason AS exception_reason, b.stripe_checkout_session_id, b.stripe_payment_intent_id
FROM public.bookings b
JOIN public.experience_availability a ON a.id = b.availability_id
LEFT JOIN kinnso_internal.booking_reservations r ON r.booking_id = b.id
LEFT JOIN public.booking_settlements s ON s.booking_id = b.id
LEFT JOIN public.booking_payment_exceptions e ON e.booking_id = b.id
WHERE b.id = '$booking'::uuid
"@
Read-StagingDb $query
Read-StagingDb "SELECT e.event_id, e.outcome, e.delivery_count FROM kinnso_internal.stripe_webhook_inbox e JOIN public.bookings b ON b.stripe_checkout_session_id = e.checkout_session_id WHERE b.id = '$booking'::uuid ORDER BY e.event_id"
Read-StagingDb "SELECT event_type, count(*) FROM public.booking_events WHERE booking_id = '$booking'::uuid GROUP BY event_type ORDER BY event_type"
```

For the separately authorized non-customer delivery check only, with Ops verifying the binding and no overlapping scheduled traffic to that sink, the sender can use:

```powershell
# OMIT dryRun only in the approved delivery window; preview suppresses this test.
Invoke-RestMethod "$Journeys/api/cron/health-alert?test=1" -Headers $CronHeaders -MaximumRedirection 0
```

Restore preview as soon as receipt is captured. For ordinary expiry observation no invocation is needed; to exercise the sweeper, use only the approved isolated staging Web hold fixture (the endpoint can expire up to 200 holds across the target):

```powershell
$ExpiryHeaders = $WebHeaders + @{ Authorization = "Bearer $env:STAGE11_WEB_CRON_SECRET" }
Invoke-RestMethod "$Web/api/cron/booking-reservation-expire" -Headers $ExpiryHeaders -MaximumRedirection 0
```

## 6. Stop and close

Stop for wrong environment, role drift, any live-mode provider action, an unapproved delivery, overbooking, a second charge/refund/settlement/receipt, unexplained financial delta, unreconciled migration/acknowledgement, missing scheduler escalation or privacy leakage. Switch **staging Web** booking off first and prove no new checkout. Revoke the fixture approvals, preserve signed callbacks and all receipts, suspend payout instructions, and reconcile by original references. Do not delete events or restore financial rows. Confirm both serving build IDs, DB flags, preview/off delivery configuration and exact ledger again. Retire fixture access and roll back any temporary callback target or sink using separately authorized staging controls.

In the completed evidence template, report `PASS`, `FAIL`, `BLOCKED` or `NOT_RUN`, UTC, operator, expectation, observation and redacted artifact links. Include independent source/build/schema binding, DB recovery and catalog hashes, provider/account mode, financial delta per currency, alert receipt or zero-delivery evidence, queue handoff, remaining issues and the next review time. Use `Get-FileHash -Algorithm SHA256` for each redacted artifact. Keep private originals in access-controlled storage; do not copy dumps, request headers, or provider/DB credentials into the ticket. Do not clear the [production checklist](commerce-stage-6-go-no-go.md) or mark production GO from this rehearsal alone.

**Preparation checks:** On the merged main commit, the 21-test release/provenance/scheduler suite passed; a clean 367-migration local replay generated deterministic type provenance (`ec6a1162…`); the two SQL files passed read-only on that replay with payment, fake checkout and email flags off; and a local packet rehearsal from baseline `20261220121000` passed failure rollback, exact commit acknowledgement, readback and no-replay refusal. All PowerShell block syntax checks passed. Hosted credentials, `psql`/backup tools on the eventual operator workstation, provider calls and actual hosted commands were not exercised.
