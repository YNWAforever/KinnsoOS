# Commerce Stage 2: Stripe booking event inbox

`POST /api/stripe/webhook` handles Web bookings, not the separate Journeys `booking_payments` flow. Apply `20261225160000_stripe_booking_event_inbox.sql` after the [Stage 1 migrations](commerce-stage-1-booking-rollback.md) and before switching Web traffic. Regenerate the database types and run `node scripts/ensure-db-types.mjs`.

Keep `BOOKING_LIVE=false` during rehearsal. Disabling new checkouts must not discard callbacks for old ones. The route uses the Stripe SDK's local signature verifier with `STRIPE_WEBHOOK_SECRET`; it needs the Supabase service client but **no Stripe API key**. It does not retrieve sessions, create checkouts, send mail or issue refunds.

## Delivery contract

Only signed `checkout.session.completed` and `checkout.session.async_payment_succeeded` events for booking payments enter `kinnso_internal.stripe_webhook_inbox`. Unrelated events, setup and subscription checkouts are acknowledged without a booking write. Invalid signatures and malformed booking events never reach the inbox.

The service-only `ingest_stripe_booking_event` RPC claims the Stripe event ID before calling the Stage 1 confirmation guard. The claim, booking changes, settlement, capacity and receipt commit in one transaction. Simultaneous deliveries of one ID wait for that transaction. A matching retry increments `delivery_count` and `last_received_at`; it cannot change the original payment facts. Separate IDs for the same Checkout session get separate receipts, but the booking guard still prevents a second confirmation.

| HTTP | Inbox result | Action |
| --- | --- | --- |
| `200` | `confirmed` or `already_processed` | No further booking write. A duplicate returns the original receipt, not the booking's current state. |
| `200` | `ignored` | An unpaid or no-payment-required completion does not reserve capacity. A delayed payment success has its own event ID. |
| `200` | `payment_exception` | Check the **current** [Ops exception queue](commerce-stage-1-booking-rollback.md#ops-exception-queue). A later verified event or an admin may already have resolved the hold. Replaying a completed receipt cannot reopen it. |
| `500` | `failed`, no receipt, or acknowledgement lost | Let Stripe retry. A failed confirmation rolls back its booking writes. The same facts may retry a failed receipt. A committed receipt is safe to replay after a network failure. |
| `409` | Conflicting facts for an existing ID | Investigate the event ID from the Web log. The original receipt and booking are unchanged. Never edit the event or delete its receipt to force acceptance. |
| `400` / `401` | Bad event/signature or missing signing configuration | Check endpoint configuration and original signed bytes. Do not disable verification. |

## Reconcile

The inbox is private. Use an approved database operator connection, not a browser or service key. Only reduced facts are stored; the raw payload, signatures, metadata and customer details are not retained. To find outstanding processing failures:

```sql
select inbox.event_id, inbox.event_type, inbox.livemode, inbox.checkout_session_id,
       inbox.first_received_at, inbox.last_received_at, inbox.delivery_count,
       inbox.outcome, inbox.reason, booking.id as booking_id, booking.status as booking_status,
       exception.status as exception_status, exception.reason as exception_reason
from kinnso_internal.stripe_webhook_inbox as inbox
left join public.bookings as booking on booking.stripe_checkout_session_id = inbox.checkout_session_id
left join public.booking_payment_exceptions as exception on exception.booking_id = booking.id
where inbox.outcome = 'failed'
order by inbox.first_received_at, inbox.event_id
limit 100;
```

For a specific delivery, replace the filter with `where inbox.event_id = 'evt_…'`. For a Checkout timeline use `where inbox.checkout_session_id = 'cs_…'`. A `booking_not_found` can mean the callback preceded the booking insert. Confirm the matching booking exists before requesting redelivery. Escalate missing references, missing availability, conflicting facts or repeated `processing_error` to Payments. Do not infer a PaymentIntent, amount or currency from the booking.

After the cause is fixed, use the provider's resend of the **original event** to the correct endpoint and mode. Check the receipt and booking again. Do not reuse an old signature header, call the service RPC manually, or synthesize new facts. A genuinely different provider event needs its own ID. Missing payment details with a bound PaymentIntent remain a Stage 1 Ops hold, not a failed delivery.

For application rollback, leave the inbox and both previous confirmation RPCs in place. Older handlers cannot record event IDs. Keep callbacks on the new handler if possible; otherwise reconcile deliveries across the rollback window against Stripe and the Stage 1 holds. Do not truncate the inbox or reverse settled bookings.

## Local checks

On an **isolated, migration-built** local stack with payment, simulated checkout and delivery flags off:

- In `apps/web`, run `pnpm exec vitest run --config vitest.offline.config.ts tests/api.stripe-webhook.test.ts` with `BOOKING_LIVE=false`. The tests sign fixture payloads locally and mock only the database boundary.
- Run `supabase/tests/stripe_booking_event_inbox.sql` through `psql -X -v ON_ERROR_STOP=1`. It rolls back, including deliberate failures in the booking event write and final receipt write. Run both Stage 1 SQL fixtures too.
- Feed `supabase/tests/stripe_booking_event_race.pgbench` to `pgbench -n --exit-on-abort -h /var/run/postgresql -c 2 -t 1 -f -` **inside the disposable database container** as the migration owner. The first client must observe the other waiting before committing an unpaid test receipt. The second checks replay and removes only that fixture. The connected CI job runs both checks.

### Local evidence, 2026-12-25

The real Web handler and Supabase client ran against local PostgREST on a disposable clone of migration head `20261225160000`. No Stripe API key, provider request or paid checkout was used. This is not a hosted rollout or a Stripe test-mode rehearsal.

| Scenario | Observed result |
| --- | --- |
| Twelve overlapping signed deliveries, one ID | One confirmation, one settlement, eleven replays. Nine database sessions were observed waiting on locks. |
| Six deliveries for the next booking after capacity ran out | One open capacity exception; no settlement for that booking. |
| Two buyers, one remaining seat, four distinct event IDs delivered twice each | One buyer confirmed, one held for capacity, one settlement. Each distinct event ID has its own receipt. Group operational alerts by Checkout session, not the number of log lines. |
| Callback before booking insert; lost reply after database commit | Each returned `500` then `200` on retry, with one settlement per booking. |
| Reused ID with conflicting facts; invalid signature | `409` and `400` respectively. Neither changed the original payment. |
| Anonymous and signed-in non-service calls to the ingest RPC | `401` and `403` respectively. |
