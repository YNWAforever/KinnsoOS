# Commerce Stage 1: booking callback rollback and refunds

For the current Web handler, also apply the [Stage 2 Stripe event inbox](commerce-stage-2-stripe-inbox.md) migration. The rollback and refund contracts here still apply.

## Rollback contract

Apply `20261225120000`, `20261225130000`, `20261225140000`, and `20261225150000` together before routing callbacks for the new Web release. The additive migrations restore the previous Web build’s two-argument, service-role-only `confirm_booking_from_webhook` RPC. They do not restore the old booking logic. `20261225150000` is required because reconciliation reads `auth.sessions` without locking it: a clean replay grants the function owner `SELECT` but not `UPDATE`, and `FOR SHARE` needs `UPDATE`.

A signature-verified paid callback handled by the old build records one durable `payment_details_missing` exception with its Checkout session and PaymentIntent. It returns HTTP `200` after the write, without confirming the booking, consuming capacity, or minting a settlement. Stripe will not automatically retry this successful delivery. Once the current handler is available, Operations reconciles each held Checkout session from the payment exception queue. The signed original-event replay remains the fallback. Do not synthesize the amount or currency from the booking.

The current handler can clear the hold only for the same Checkout session and PaymentIntent with provider amount and currency present. It still enforces the amount, currency, availability and capacity checks. A resulting refund-eligible exception stays open across later callbacks, even if capacity reopens.

## Ops exception queue

Ops opens `/{locale}/admin/bookings/exceptions` from the bookings page. The queue reads `booking_payment_exceptions` through the signed-in session and row security. It shows open or resolved rows, the booking and Checkout session, the stored Stripe amount when one has been verified, and the exception reason. It does not show guest email or raw provider metadata.

Any active Ops member can read the queue. Only an admin or owner sees **Verify Stripe payment** on a pending booking whose open reason is still `payment_details_missing`. The form submits the booking id and an operator reason. The server reads the Checkout session and PaymentIntent already bound to that hold, retrieves that Checkout session from Stripe, and accepts the result only when the session is complete, paid, and matches both stored references. Amount and currency come from that Stripe response. The write RPC rechecks the live Ops session, confirms through the existing capacity guard, and records one `booking.callback_reconcile` audit row. A confirmed booking leaves the open queue. A capacity or amount failure stays open with the updated reason. A booking that is no longer held is left unchanged.

This verification is read-only at Stripe. It does not create a Checkout session, send email, or issue a refund. Refunds remain the separate admin action, and they still use the PaymentIntent stored on a verified exception.

If Stripe retrieval is unavailable, leave the hold in place and use the signed original-event replay as the fallback. Do not type an amount or currency into the queue.

## Refund authority

For a pending booking, the admin-only action uses the PaymentIntent from its open, verified exception, not the blank booking-row field. The database refuses unresolved amount/currency evidence, closed exceptions, mismatched Checkout sessions, and references assigned to another booking. Stripe refund retries retain the booking-scoped idempotency key. Confirmed and completed bookings use the existing refund path.

## Verification and release limits

- A rollback-only PostgreSQL fixture covered service-only callback grants, the legacy hold and its replay, capacity, cross-booking conflicts, admin-only refund lookup, and recording a refund receipt.
- The exact pre-change Web webhook and the current webhook each returned `200` for valid fixture callbacks through local PostgREST. The old handler rejected a bad signature with `400`. The real refund action passed the exception’s PaymentIntent to an offline Stripe stub, and Supabase recorded the booking as refunded and the exception as resolved.
- A second rollback-only fixture covered queue visibility, admin-only hold lookup, rejection of a non-admin or expired session, PaymentIntent mismatch, confirmation, duplicate reconciliation, the capacity guard, and attributed audit rows.
- The real queue query and reconciliation action ran against a disposable local PostgREST clone. Two legacy holds appeared in the open queue. Retrieving the stubbed paid Checkout session confirmed the first booking and moved it to Resolved. The second booking stayed open as `capacity_exhausted` with the verified amount. A replay returned `no_longer_held`. Stripe was read twice and never written. The Auth `getClaims()` boundary was stubbed; the database still revalidated the fixture Ops session.
- `BOOKING_LIVE=false`; the database payment, simulated-checkout, and email flags remained off. No live provider request, deployment, or change to the primary local Supabase stack was made.

Keep paid booking off until Stripe test-mode and hosted rollback rehearsal are approved and verified. The local checks demonstrate the queue and held-callback workflow; they are not evidence of a hosted cutover, a live Stripe read, or a refund.
