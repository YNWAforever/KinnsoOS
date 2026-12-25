# Commerce Stage 6: rehearsal and production go/no-go

**Decision: NO-GO for paid booking.** The local rehearsal passed. It is not hosted acceptance or authority to deploy, enable bookings, send notifications, refund a real payment, or pay out funds. Leave `BOOKING_LIVE=false`.

Stage 10 local closure is recorded in [Commerce Stage 10](commerce-stage-10-production-readiness.md). No unverified local software gate remains in that matrix; all unchecked hosted approvals and drills below still apply.

The [Stage 11 hosted runbook](commerce-stage-11-hosted-staging-verification.md) provides operator commands, approval and evidence templates. The merged Stage 0–10 candidate on main contains 367 migrations and passed CI; the Stage 11 template pins its migration and type digests. No hosted gate was executed in Stage 11 preparation.

## Local evidence

On 2026-12-25 UTC the working-tree Web and Journeys modules ran against loopback PostgREST on an owned disposable Supabase clone at migration `20261225190000` (368 migrations). The real checkout gate refused checkout without any database or provider calls. Separately, an in-process test substituted only the checkout enable decision to exercise the code behind the gate; the runtime environment and database payment, simulated-checkout and email flags remained off.

| Scenario | Observed |
| --- | --- |
| Guide-attributed, last-seat checkout | Both buyers passed the public availability check and reached the reservation RPC together. One Checkout session was created by the fixture, matching the database's 35-minute hold; the booking kept its guide and creator attribution. The other buyer was refused. |
| Callback and lost acknowledgement | A bad signature returned `400`; an unpaid completion stayed pending. A locally signed delayed-success event confirmed the booking even when its reply was dropped. Six matching replays were acknowledged; a changed event with the same ID returned `409`. One confirmation and one settlement persisted. |
| Completion and payout | A non-owner could not complete the booking. An analyst could export but not record a payout. A wrong amount was refused. A failed creator transfer was retained, a retry succeeded, and a replay returned the same receipt. The HKD 1,200 split was HKD 960 merchant, HKD 120 creator and HKD 120 platform. |
| Refund after payout | Five concurrent refund submissions reached the in-process Stripe fixture once. An interrupted booking write raised a refund alert. Recording the already-verified fixture receipt reconciled it without another refund. Three recoveries preserved all original paid references. The settlement remained disputed, and refunded earnings were excluded from the creator's current totals. |
| Expired and rollback-era payments | An expired hold stopped consuming capacity before the sweeper. The late callback opened a `reservation_expired` exception, and Ops refunded via its bound PaymentIntent without creating a settlement. A separate payment held by the old two-argument RPC cleared through current Ops verification; refunding it before payout voided its unpaid legs. |
| Cleanup and notification controls | A failed checkout request released its hold; the quota blocked a further attempt. All final commerce alert counts were zero. No live Stripe calls, webhook delivery attempts, in-app notification rows or email outbox rows. Fixture data and the temporary PostgREST sidecar were removed. |
| Stage 8 pilot and seat release | Guest, empty-pilot, unapproved-account, other-slot and revoked approvals were denied; overlapping requests for one seat limit admitted one. A confirmed full refund returned its exact seat atomically; completed and expired-hold refunds returned none, and duplicate receipt writes did not release twice. |
| Stage 9 operations | Ops admin approval grant, update, revoke and re-grant worked with audit rows and active-session enforcement; analyst writes were refused. A lost-acknowledgement refund was reconciled by reading the provider receipt once and recording it without another refund. |

The rehearsal tests application modules, SQL permissions and transactions, and PostgREST with fixture session identities and offline provider responses. It does **not** test hosted sign-in, a real Stripe Checkout page, actual payment and refund timing, real transfer statements, hosted notification delivery, hosted failover or peak traffic.

## Production blockers

| Owner | Required before a GO |
| --- | --- |
| Payments engineering / DB | **Enforce provider-reference ownership on the release target.** Local migration `20261225200000` removes browser booking inserts and provider-reference writes. The disposable rehearsal denied those grants and still confirmed a service-role checkout and a legacy two-argument callback. Hosted grants, policies, and any pre-existing inconsistent references are not proven by that local result. |
| Product / Payments / Ops | **Approve the implemented seat policy.** Stage 8 releases a confirmed booking's exact seats once when a full refund is recorded before fulfillment. Completed bookings retain seats and require payout recovery; pending exceptions never held confirmed seats. Partial refunds and customer self-service cancellation are not implemented. Approve those boundaries and the expired-hold policy on the release target; a refund is not a general cancellation rule. |
| Finance / Ops | **Approve the refund workflow.** Ops exception and reconciliation pages link the audited refund action; the alerts page has separate Close alert and Record verified refund actions. Stage 9 rehearsed an offline provider receipt read and reconciliation locally. That is not an approved on-call procedure: rehearse succeeded, pending, failed, unknown, mismatch and lost-acknowledgement cases with the actual roles on hosted staging. An unknown result is not permission to resend. |
| Product / Platform | **Operate the server-side pilot gate.** The Stage 9 Ops admin console provisions, updates and revokes exact traveler/slot approvals with audit rows; analysts can view but not change approvals. Approvals start empty and `BOOKING_LIVE=false` remains the global stop. Name an approval operator, prove deny/approve/revoke/expiry on hosted staging with approved test accounts, and approve supply and volume caps before any flip. |

## Release checklist

Treat every unchecked item as **NO-GO**. Attach dated evidence, the exact environment and candidate, and the named sign-off to the release record. A rollback or material change invalidates affected evidence.

- [ ] **Platform — Candidate:** Pin the reviewed commit and Web/Journeys build IDs, target Supabase project, ordered migration list and hashes, and generated type provenance. Reconcile the target's actual ledger, grants, function owners and RLS against the candidate; do not infer hosted parity from the local head or replay the entire historical chain. Run CI, type checks, builds and connected fixtures against those exact sources.
- [ ] **DB owner — Backup and change approval:** Follow [migration transaction guards](../../scripts/MIGRATION_RELEASE.md). Obtain separate explicit approval for the exact project and change set. Verify the consistent backup and restore, and rehearse a failed apply, committed apply, catalog postcheck, missing acknowledgement and app rollback. Validate the [last-good callback path](commerce-stage-1-booking-rollback.md) on the upgraded staging schema.
- [ ] **Payments — Hosted test-mode:** On the exact approved staging origin, prove Stripe account/mode, endpoint, key scope and signing configuration. With test fixtures, verify one last-seat payment; invalid, duplicate, delayed and out-of-order callbacks; mismatched payment facts; expiry; and provider retries. Check amount/currency and Checkout/PaymentIntent bindings, and reconcile one payment to one financial decision. Do not put test and live data under the same endpoint or ledger.
- [ ] **Finance — Refunds and payouts:** Reconcile the provider's succeeded, pending, failed and unknown refund states, including a lost database acknowledgement. Verify the full amount, currency and original payment before marking a full refund recorded. Confirm settlement arithmetic, allowed currencies and precision, evidence and idempotency on the approved payout rail, returns/reversals, and statement totals. Existing unallocated creator batches are not a second instruction to pay a booking commission. No unexplained payment, refund or payout delta is acceptable in the drill.
- [ ] **Ops / Platform — Alerts and support:** Confirm role and origin checks, owner and escalation SLA for each alert, and visibility of a missed scheduler run. Approve the precise alert destination and run a separate authorized staging notification drill with a non-customer endpoint. Verify support intake, privacy access, reconciliation queries/exports, and a queue handoff to a second operator. Do not enable outbound commerce alerts merely because preview passed.
- [ ] **Product / Finance / On-call — Controlled release:** Approve markets, currencies, tax and cancellation rules, creator payout/hold terms, support hours, pilot eligibility and an explicit volume cap. Assign a person who can stop new checkout, a Finance reviewer, and a backup operator. Record the initial reviewed bookings and set a stop/go review date before expanding traffic.
- [ ] **Platform / Ops — Pilot operation:** Record who may use the admin approval console, a short expiry default and a review cadence. Confirm the hosted approval table starts empty, a denied user makes no reservation, an approved test account can check out, and a revoked approval cannot attach a session. Keep the roster private. Stop a pilot by clearing `BOOKING_LIVE`, then revoke approvals without deleting financial history.

Before the release decision, read back the **effective** runtime configuration of both deployed apps. Keep Web `BOOKING_LIVE=false`, Journeys paid capabilities/flags disabled, simulated checkout and live email disabled, and commerce alerts `off` or `preview`. The Journeys payment flag is **not** a Web checkout kill switch. Change one control at a time, only after the matching approval.

## Stop and rollback

Stop on any duplicate charge/refund/payout, over-capacity confirmation, unexplained money difference, lost callback/refund evidence, failed access control, unavailable alerts without a human watcher, or breach of the approved exception SLA. Until a stop is cleared by Payments, Finance and Ops:

1. Turn off **new** checkout on the serving Web deployment, suspend any cohort expansion and pause affected payout instructions. Verify the real public path refuses new checkout; do not disable ingestion of signed callbacks for already-open sessions.
2. Keep callbacks on the known compatible handler. If you must roll back the app, confirm the exact previous build against the migrated database and monitor held callbacks, permitted Ops writes and replay. Do not roll back financial rows or restore obsolete broad mark-paid permissions.
3. Reconcile payment and refund receipts against the provider and payouts against the rail using original references. If a migration or payment write has an unknown result, read back evidence before attempting anything again. Record the incident timeline, financial delta, affected bookings, and operator handoff before requesting a new GO.

## Re-run locally

With the ownership-checked, unlinked rehearsal database running, the type provenance current and the pinned PostgREST image already cached, run the following from the repo root. The optional positional argument is a state-file path under `.local-private`.

```powershell
$env:BOOKING_LIVE = 'false'
$env:KINNSO_PAYMENTS_ENABLED = 'false'
node scripts/rehearse-commerce-local.mjs
```

The script uses the isolated ledger, refuses a remote Docker endpoint or a linked project, removes its own clone and loopback sidecar, and writes a redacted `STAGE6-*.json` receipt alongside the state file. It leaves the already-running rehearsal source alone. Stop that container separately; do not reset or migrate the primary local stack. Run `node --test tooling-tests/commerce-rehearsal.test.mjs` to verify the fail-closed preflight without starting Docker.
