# Commerce Stage 5: Ops alerts

Apply `20261225190000_commerce_ops_alerts.sql` after [Stage 4](commerce-stage-4-settlement-payout.md), regenerate database types, and run `node scripts/ensure-db-types.mjs`. Do not enable paid booking to monitor or reconcile existing records.

## Alert policy

| Signal | Becomes actionable | Outbound cadence when enabled |
| --- | --- | --- |
| Aging Web payment exception | Still open 24 hours after creation. Updating the reason does not restart the clock. | Daily at 08:00 UTC |
| Web refund needs review | A provider failure, an unknown result, or a succeeded refund without a confirmed booking write. An attempt with no result for 15 minutes or a pending provider result for 24 hours also qualifies. | Hourly |
| Overdue Web booking payout | A positive, unpaid merchant or creator leg seven days after a recorded booking completion. Disputed and refunded settlements, platform postings, and bookings with no completion evidence are excluded. | Daily at 08:00 UTC |
| Overdue creator payout batch | A batch is still pending at its stored `target_at`. Batches are counted separately; they are not allocated to booking payout legs. | Same daily payout digest |

The private queue at `/{locale}/admin/bookings/alerts` shows current counts and the oldest 25 items per category, independent of the outbound digest windows. Use its links to open the existing workflows. An overdue payout is a review item, not permission to send money. Journeys booking-request payment and provider refund flows are separate and are not covered by these Web booking alerts.

Web writes a refund attempt before contacting Stripe. A second request for the same booking is blocked while the first attempt remains open. An open attempt also blocks recording a new paid booking payout receipt. A succeeded Stripe response can mark a booking refunded; other provider statuses cannot. A lost provider response is unknown, not proof of failure. If recording the outcome is interrupted, the started-at timeout still surfaces the attempt.

- **Failed, stale, or unconfirmed:** Check the original payment and provider history. An Ops admin may close the alert only after verifying no refund succeeded or remains pending, and must record the evidence. A recent unknown or pending attempt cannot be dismissed. Do not immediately retry a provider refund or change its idempotency key to force a new request.
- **Successful refund not recorded:** Do not close the alert or send another refund. Verify the successful provider receipt for the same booking, then use the existing authenticated Ops refund-recording RPC `admin_cancel_and_refund_booking` with the verified Stripe refund ID and operator reason. Recording the refund closes its attempt atomically. Review Stage 4 payout recovery separately.
- **Aging payment exceptions and overdue payouts:** Resolve the underlying exception or update the settlement or batch using verified evidence. They leave the queue when no longer due; there is no dismiss button for these items.

## Scheduler, preview, and release

The existing Journeys `/api/cron/health-alert` job owns delivery. Its schedule and destination did not change. The Stage 3 Web reservation-expiry route is registered as unscheduled. At the hourly or daily window the health job can combine commerce and other active health alerts in one message. It uses the private aggregate-only `get_commerce_alert_snapshot` RPC with an approved Supabase origin and a server-side `KINNSO_SUPABASE_SERVICE_ROLE_KEY` or `KINNSO_SUPABASE_SECRET_KEY`. Counts are sent, not booking identifiers, provider references, email addresses or reasons. The Ops queue uses a separate live-session-checked RPC.

`KINNSO_COMMERCE_ALERTS_MODE` is **off** by default. `preview` evaluates every current commerce condition on each authorized invocation and suppresses *all* delivery through this health route, including `?test=1`. `live` uses the existing webhook binding; `?dryRun=1` still forces no delivery. An invalid mode fails closed. A missing or unreadable commerce snapshot is reported as monitoring unavailable, not zero incidents. Existing unrelated jobs and manual test routes are not controlled by this flag.

Keep the mode off or in preview until Finance and on-call Ops approve the thresholds, destination and escalation ownership. Then rehearse at the exact staging origin with an approved non-customer destination; make sure a missed scheduled run is visible to on-call. A safe rollback is switching to `off` without dropping alert or refund-attempt data. Continue watching open refunds in the Ops queue; an older Web build will not create new attempt evidence.

## Local verification

`supabase/tests/commerce_ops_alerts.sql` runs in the connected CI rollback fixture. It covers age boundaries, failed/unknown/pending/interrupted refund states, payout blocking and recovery, and role grants. On 2026-12-25 the real refund action and health route ran against a disposable local Supabase PostgREST clone. The preview found one aging exception, two refund issues, two overdue booking legs, and one overdue creator batch. Five duplicate refund requests were rejected; refund alerts cleared after reconciliation, and all remaining counts reached zero when their underlying records were resolved. No in-app notifications or mail outbox records were created; the unrelated payout-batch notice trigger was disabled only inside the rehearsal clone and rollback fixture. Stripe responses were stubbed in-process, and the preview ran with a configured dummy destination and no outbound request. This is not evidence of a hosted alert or provider payout.
