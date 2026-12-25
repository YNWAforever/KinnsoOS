# Commerce Stage 8: server-side pilot eligibility and refund seat release

Apply `20261225210000_booking_pilot_and_refund_seats.sql` after [Stage 7](commerce-stage-7-provider-references.md). Regenerate database types and run `node scripts/ensure-db-types.mjs`. Keep `BOOKING_LIVE=false` and do not enable outbound commerce alerts locally.

## Pilot eligibility

`BOOKING_LIVE` remains the global off switch. Turning it on does not open checkout to every visitor. A signed-in, non-anonymous traveler also needs a current row in `kinnso_internal.booking_pilot_approvals` for the exact experience, availability slot, slot date and maximum seats. Rows are empty by default. Guests and unapproved accounts receive no checkout.

The page, checkout action and database reservation all require that allowance. Revoking or expiring an approval after the page loads blocks both reservation and Checkout-session attachment. Pending expired holds do not count until released or confirmed; confirmed reservations and unrefunded completed bookings consume their quantity. Closing or filling the slot and revoking the traveler also stop the allowance. Existing callbacks for already-open Checkout sessions retain their compatibility path.

The browser roles and `service_role` have no direct table access or helper execution. [Stage 9](commerce-stage-9-pilot-operations.md) adds the audited Ops admin console for provisioning and revoking rows. For break-glass database maintenance, an approved database owner can still manage a bounded row with a decision reference and short expiry:

```sql
insert into kinnso_internal.booking_pilot_approvals (
  traveler_user_id, experience_id, availability_id, slot_date, seat_limit, approval_reference, expires_at
) values (
  '<approved auth user uuid>', '<experience uuid>', '<availability uuid>', '<slot date>', 1,
  '<approved ticket reference>', <timestamptz expiry>
);
```

Set `revoked_at` to withdraw an approval; retain the row for review. Check `public.list_my_booking_pilot_slots` after provisioning and revocation. There is no self-service enrollment, guest code, invite UI or API. A named pilot-approval operator, review cadence and bounded supply list are release gates.

Before applying on a target with existing commerce rows, verify these preflight queries return no rows:

```sql
select btrim(metadata->>'stripe_refund_id') as refund_id, count(*)
from public.booking_events where event_type = 'ops_cancelled_refunded'
group by 1 having count(*) > 1;

select b.id from public.bookings b
join public.experience_availability a on a.id = b.availability_id
where b.status = 'confirmed' and (
  a.booked_count < b.qty
  or a.booked_count < (select coalesce(sum(other.qty), 0) from public.bookings other
    where other.availability_id = b.availability_id and other.status in ('confirmed', 'completed'))
  or exists (select 1 from kinnso_internal.booking_reservations r where r.booking_id = b.id
    and (r.status <> 'confirmed' or r.availability_id <> b.availability_id or r.qty <> b.qty))
);
```

The migration fails atomically if either invariant is already violated; repair with reconciled evidence before retrying.

## Refund seat release

The existing audited Ops refund action sends the full original amount through Stripe using the server-resolved PaymentIntent. A provider response is accepted only when its succeeded refund ID matches the server attempt and the response reports the same PaymentIntent, full minor-unit amount and currency. A mismatch or unknown result records a reviewable issue and changes neither ledger nor seats. Reconcile the original payment; do not resend a refund.

A full refund recorded for a **confirmed** booking atomically:

1. Returns the booking's seats in `experience_availability.booked_count`, guarded against underflow and against a mismatch with current confirmed bookings.
2. Marks its confirmed reservation `released`.
3. Marks the booking `refunded`, the settlement `disputed`, closes its refund attempt and records one refund event and audit entry.

Any error, including an audit or receipt-write failure, rolls back every change. A retry with the already-recorded full refund ID is a no-op. A different refund ID for that booking or reuse of a refund ID on another booking is refused.

A refund of a **completed** booking marks the settlement disputed and queues payout recovery without releasing seats. Expired-hold, amount-mismatch and other pending exceptions resolve without changing capacity because their seats were never confirmed. The action does not implement partial refunds or customer self-service cancellation. Product, Payments and Ops must approve those boundaries and the confirmed-before-fulfillment release rule.

## Local verification

On 2026-12-25 UTC, against the owned, migrated rehearsal database with `BOOKING_LIVE=false`, payments/simulated checkout/email flags `off`, locally signed webhooks and an in-process Stripe stub:

- An empty pilot denied checkout before any reservation. Guests, unapproved accounts, a different slot, revoked approvals and an unmatched session were denied. Two simultaneous two-seat requests for one two-seat approval produced one reservation.
- Revocation after reservation denied attachment without changing booking or provider references. An existing callback still confirmed its booking.
- Partial, unconfirmed and failed refunds changed no capacity. A confirmed full refund returned one seat atomically; a new approved buyer reserved it. Completed and expired-hold refunds returned no seats. Four duplicate receipt recordings were no-ops.
- The Stage 8 SQL fixture checked failure rollback, slot closure, approval volume after refund, cross-booking receipt reuse and browser privileges. The commerce rehearsal still admitted only one of two last-seat buyers and recovered payout/refund evidence.
- No in-app notification, email outbox row, live Stripe call or delivery attempt occurred. The primary local stack was not migrated or reset.

This is local evidence against fixture identities, not hosted acceptance, operator training or real Stripe behavior. Production remains **NO-GO**; see [the release checklist](commerce-stage-6-go-no-go.md).
