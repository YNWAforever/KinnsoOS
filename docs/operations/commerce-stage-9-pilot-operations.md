# Commerce Stage 9: pilot approval operations and refund reconciliation

Apply `20261225220000_booking_pilot_operations.sql` after [Stage 8](commerce-stage-8-pilot-and-refund-seats.md), regenerate types and run `node scripts/ensure-db-types.mjs`. Keep `BOOKING_LIVE=false` for local rehearsal.

## Pilot approval console

Open `/{locale}/admin/bookings/pilot` from **Bookings & Settlements → Pilot approvals**. Current-session Ops admins and owners can provision or update an approval for one traveler email and one open, future, bookable slot. The database derives the slot date and experience; operators cannot approve another slot or extend beyond 168 hours. Seat limits remain 1–10. Every grant, update and revocation requires a reason, writes one `ops_audit_log` row with the acting member and approval facts, and cannot be executed by an analyst, guest or `service_role`.

The same console lists active, expired and revoked approvals. Revoke is available for active rows and leaves the row and capacity/refund history intact. Re-granting updates the same traveler/slot key after review. The console is intentionally separate from the public booking page; there is no traveler self-enrollment or invite flow.

## Refund alert reconciliation

Open `/{locale}/admin/bookings/alerts` as an Ops admin. A refund alert offers two different actions:

- **Close alert** is only for a verified outcome with no successful or pending provider refund. It records the existing idempotent `close_booking_refund_alert` evidence and does not move money.
- **Record verified refund** is for an existing succeeded Stripe refund, including a lost booking acknowledgement, an unknown original response or a pending refund that later succeeded. The server reads the refund directly from Stripe, requires a succeeded refund with the exact booking PaymentIntent, full minor-unit amount and currency, then calls the existing atomic `admin_cancel_and_refund_booking`. It never calls `refunds.create` and never retries or changes the refund. A mismatch or unreadable provider response records nothing.

The original ledger action still enforces idempotent receipt storage, seat release, settlement dispute, payout recovery, and refusal to reuse the refund id for another booking. Alert UI visibility requires an active admin session, and the database RPCs enforce that independently of the rendered page.

## Local rehearsal

On 2026-12-25 UTC, at migration `20261225220000` on the owned disposable database, with `BOOKING_LIVE=false`, payments/simulated checkout/email flags off and in-process provider responses:

- `supabase/tests/booking_pilot_operations.sql` passed inside rollback. It verified browser privilege boundaries, analyst denial, admin grant/update against one row, bounded expiry, audit rows, eligibility and slot validation, revoke/re-revoke behavior, console listing, slot denial after revocation, server-bound refund terms and analyst denial for those terms.
- `scripts/rehearse-commerce-local.mjs` provisioned all pilot approvals through the admin RPC, checked the analyst console and denial, revoked and re-granted an approval, and verified checkout still enforced the new limits. It recorded one lost-acknowledgement refund through the verified-refund action after reading the provider receipt once; no second refund was created.
- All nine commerce SQL fixtures rolled back cleanly. The targeted Web/booking/UI tests, type check, changed-file lint, `ensure-db-types` and `git diff --check` passed.
- No live Stripe call, notification, email outbox write or delivery occurred. The primary local stack stayed at `20261210195059`.

This does not prove hosted permissions, actual provider behavior, on-call handoff or production sign-off. Paid booking remains **NO-GO** until the hosted checklist in [Stage 6](commerce-stage-6-go-no-go.md) is completed with named operators.
