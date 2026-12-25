# Commerce Stage 10: production readiness closure

**Decision: NO-GO for paid booking.** This completes the software-side review on the local candidate. It does not grant deployment, payment, refund, payout, notification or hosted-schedule authority. Every hosted approval in the [release checklist](commerce-stage-6-go-no-go.md) remains unchecked.

This remains the historical record of the pre-merge local working candidate at migration `20261225220000` (371 files on that working tree). The commerce implementation and its 367-migration schema are now merged on main at `923f3f75178df5f8c2fb54ff86d6668772f8f98d`, where main CI passed; the 371-file digest below is historical and must not be reused for that candidate or hosted staging.

The separately reviewed commerce change set uses the 13 booking migrations `20261225120000`–`20261225220000` plus the `20261225100000` email-delivery lease prerequisite. It excludes the unrelated editorial, Copilot, worker and agent-revision changes in that historical checkout. The merged main candidate has 367 migrations and type provenance `ec6a1162…`. Verify the exact candidate's ledger and type receipt; do not reuse the historical 371-file digest. CI checks the compiled Web app with booking off and uses rollback-only or offline fixtures for commerce mutations; it does not use Stripe credentials.

## Closed locally

| Checklist area | Software evidence | What remains outside the local machine |
| --- | --- | --- |
| Candidate | Historical pre-merge working-tree inventory at `20261225220000` (371 migrations), matching local type provenance (`2d02693d…`), no live provider credentials required by the local harness, and flag defaults verified in local env files (`BOOKING_LIVE=false`, `AGENT_LIVE=false`). The merged main candidate has 367 migrations and type provenance `ec6a1162…`. | Pin commit/build IDs and read back the actual hosted project, ledger, grants, function owners, RLS, and effective environment. |
| Backup and change approval | Rollback-only commerce fixtures, injected-failure rollback for refund writes, migration transaction guard tests and the earlier isolated logical backup/restore and failed-transaction rehearsal passed locally. | Take and verify a consistent managed backup, obtain separate approval for the exact project/change set, and execute the hosted failed-apply/committed-apply/postcheck drill. |
| Hosted Stripe test-mode | Application, webhook signature, inbox dedupe, reservation race, lost acknowledgement, expiry, event replay/conflict, seat release, refund verification terms and refund reconciliation were rehearsed offline through local PostgREST with in-process Stripe responses. | Use an approved hosted staging origin and test-mode Stripe account; prove keys, endpoint, signature, actual Checkout, delayed/invalid events, expiry and provider retry behavior. No live Stripe call was made. |
| Refunds and payouts | Full-refund provider fact checks, refund attempt blocking, payout evidence/recovery, seat accounting, exact currency/minor units, earnings exclusion, verified-refund lookup, idempotent retries and conflicting refund-id refusal passed SQL and Web fixtures. | Finance must reconcile real statements/refund states on the approved rail and sign off thresholds, recovery and payout ownership. |
| Alerts and support | SQL alert boundaries, preview suppression of all delivery, aggregate snapshot validation, malformed/missing snapshot handling, private session-checked Ops queue and role checks passed. Scheduler ownership tests pass; local runtime has no commerce mode enabled. | Name owners and SLAs, visibly prove a missed scheduler run, approve an exact non-customer destination and run the hosted notification drill. Keep commerce alerts `off` or `preview` until then. |
| Controlled release | Pilot gate is default-deny, server-enforced at page/action/RPC boundaries, seat-limited and audited. Refund and approval operations are role-gated and audited; public and browser writes are denied. | Product/Finance/Ops must record markets, currency/tax/cancellation rules, payout hold terms, support hours, volume cap, initial reviewed bookings, kill-switch owner, Finance reviewer and backup operator. |
| Pilot operation | Stage 9 admin console grant/update/revoke/regrant and analyst read-only denial passed local rehearsal; approvals start empty; revoked approval cannot attach a session; callbacks for existing Checkout sessions remain compatible. | Name approval operators and expiry/review cadence. On hosted staging confirm the approval table starts empty, denied users create no reservation, an approved test account checks out, and revocation blocks attachment. |

## Local runtime snapshot

- Historical working candidate: migration head `20261225220000`, 371 migrations, generated type provenance `2d02693d…` matching that working tree. Merged main candidate: commit `923f3f7`, 367 migrations, migration digest `3b92592f…`, type provenance `ec6a1162…`, main CI green.
- Primary local Supabase remains untouched at `20261210195059` and must not be treated as a candidate ledger.
- Owned disposable rehearsal database was migrated, exercised, confirmed free of fixture rows, and stopped.
- Local Web env sets `BOOKING_LIVE=false` and `AGENT_LIVE=false`; Journeys env has `KINNSO_ENVIRONMENT=local` and no positive paid/notification/alert mode. Missing flags default off where supported.
- Latest offline commerce receipt: `.local-private/stage0-20261225/STAGE8-e81b0fe6e26a.json` (pilot operations and verified-refund reconciliation fields are included in that receipt).
- No live Stripe request, outbound notification, in-app notification or email outbox row was created during verification.

## Remaining release act

The remaining blockers are approvals and observed hosted behavior, not unverified local code paths. Close them in this order:

1. Commit and review the candidate; freeze the commit, build IDs, migration list with SHA256 hashes and types provenance.
2. On approved hosted staging, apply under the transaction guard, reconcile catalog/grants/policies/owners, validate the legacy callback path and keep Web `BOOKING_LIVE=false`.
3. Rehearse Stripe test-mode callbacks, expiry, refunds, lost acknowledgements and payment/payout reconciliation with named Finance/Ops roles; keep commerce alert delivery preview/off unless separately authorized for a non-customer endpoint.
4. Provision a small named pilot using the Stage 9 console, confirm denial/approval/revocation, then record formal GO decisions and stop/go review date.

The final release record must include the exact environment, candidate and operator names for each unchecked item. This document intentionally does not change the **NO-GO** decision.

Use the [Stage 11 hosted verification runbook and templates](commerce-stage-11-hosted-staging-verification.md) to prepare and record the staging rehearsal. The runbook records the merged-main offline packet rehearsal; Stage 11 is not execution approval.
