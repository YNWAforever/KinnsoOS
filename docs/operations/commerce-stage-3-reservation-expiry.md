# Commerce Stage 3: checkout reservation and expiry

Apply `20261225170000_booking_reservation_expiry.sql` and `20261225171000_public_availability_holds.sql` after the [Stage 2 inbox](commerce-stage-2-stripe-inbox.md). Regenerate database types and run `node scripts/ensure-db-types.mjs`.

Keep `BOOKING_LIVE=false` during rehearsal. A checkout reservation is created only after the existing booking-off gate, input validation, rate limit, and a public remaining-seat check. The database is the authority for the hold.

## Policy

- A hold lasts **35 minutes** from the database clock. Stripe Checkout is created with the same `expires_at`. The extra five minutes above Stripe's 30-minute minimum leaves time to create the session.
- Active holds count against remaining seats. Public availability uses `list_public_availability`, which subtracts confirmed bookings and holds whose `expires_at` is still in the future. Expired holds stop counting immediately, even if the sweeper has not run.
- The reservation, booking, and Stripe session are attached only when the provider expiry matches the hold. If Stripe creation fails, the hold is released. If the session cannot be attached, Web expires that Stripe session first and releases the hold only after Stripe confirms expiry.
- A paid callback confirms only while the hold is still active. A payment that arrives after expiry stays `pending_payment`, does not consume capacity, and opens a `reservation_expired` exception with the verified PaymentIntent, amount, and currency. Ops can refund that exception through the existing refund action.
- A legacy callback with missing amount or currency still records `payment_details_missing`. If the hold is still active, a later verified callback can confirm it. If the hold has expired, the verified replay becomes `reservation_expired`.
- `GET /api/cron/booking-reservation-expire` expires at most 200 due holds per call and requires `CRON_SECRET`. The schedule is **not** activated in `apps/web/vercel.json`. Correctness does not depend on the sweeper.

## Reconcile

Use the Stage 1 exception queue for `reservation_expired`. The booking remains pending until Ops refunds it. Do not confirm an expired hold by hand, and do not extend `expires_at`.

```sql
select reservation.booking_id, reservation.status, reservation.expires_at, reservation.closed_at,
       booking.status as booking_status, booking.stripe_checkout_session_id,
       exception.reason, exception.status as exception_status
from kinnso_internal.booking_reservations as reservation
join public.bookings as booking on booking.id = reservation.booking_id
left join public.booking_payment_exceptions as exception on exception.booking_id = booking.id
where reservation.status in ('held', 'expired')
order by reservation.expires_at, reservation.booking_id
limit 100;
```

## Local checks

On an isolated migration-built stack with payment, simulated checkout, and email off:

- Run `supabase/tests/booking_reservation_expiry.sql` with `psql -X -v ON_ERROR_STOP=1`. It rolls back.
- In `apps/web`, run the offline booking-action, public-availability, reservation-expiry cron, and Stripe webhook tests with `BOOKING_LIVE=false`.

On 2026-12-25, a disposable local PostgREST clone showed two concurrent reservations for one seat producing one hold and one refusal. The public remaining count for that seat was zero while the hold was active. A signed paid callback confirmed the hold once. After the hold was forced past its deadline, the expiry route closed it, and a later paid callback opened one `reservation_expired` exception visible in the Ops queue. Releasing an unattached hold returned the seat. No Stripe API key or live Stripe call was used. This is not a hosted rollout or a Stripe test-mode rehearsal.
