# Commerce Stage 7: server-only Stripe references

Apply `20261225200000_booking_provider_reference_ownership.sql` after [Stage 5](commerce-stage-5-alerts.md). Regenerate database types and run `node scripts/ensure-db-types.mjs`. Keep `BOOKING_LIVE=false`.

Browser roles `anon` and `authenticated` can no longer insert bookings or write `stripe_checkout_session_id` and `stripe_payment_intent_id`. The insert policies that allowed those writes are removed. Checkout still reserves, attaches, and confirms only through the existing service-role RPCs. The two-argument callback remains available for Checkout sessions created before amount and currency were required.

The migration refuses to apply when an existing booking or payment exception already has a malformed or conflicting provider reference. It does not rewrite payment rows or invent a server attachment for a historical reference. Review any remaining provider references on the target before a release decision.

## Verify locally

Use an isolated database with payments, simulated checkout, and email off. Do not reset or migrate the primary local stack.

```powershell
docker exec -i <owned-rehearsal-container> psql -X -v ON_ERROR_STOP=1 -U <database> -d <database> < supabase/tests/booking_provider_reference_ownership.sql
```

The fixture rolls back. It checks that browser inserts are denied, service-role reservation and confirmation still bind references, and a legacy two-argument callback still opens `payment_details_missing` without confirming the booking.

Ops admins can start the existing refund action from an eligible payment exception or from booking payout reconciliation. The form sends only the booking id and a reason. The action still loads the PaymentIntent on the server. Analysts can see the queue but cannot start a refund.

Stage 8 adds server-side pilot eligibility and full-refund seat release. See [Commerce Stage 8](commerce-stage-8-pilot-and-refund-seats.md).
